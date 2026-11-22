# DeepSeekHarness (DSH) vs. Binder — 基础架构与层 B 功能模块深度技术对比（含外显描述）

- **文档定位**：L4 源码级技术架构对比审计（承接 [dsh-vs-binder-agent-audit-2026-11.md](./dsh-vs-binder-agent-audit-2026-11.md) 的三层切分模型，自底向上剖析**基础技术架构**与 **层 B：纯 Agent 内核 6 大功能模块**）
- **审计日期**：2026-11-21
- **统一对比口径**：
  - **第一部分：基础技术架构对比**（运行时微内核 vs 静态状态机、作用域与隔离、数据与事件底座、装配与扩展机制、进程与通信模型）——每项底座技术后紧跟**外显描述**；
  - **第二部分：层 B 各功能模块逐项技术对比**（B1–B6 共 6 大模块）——每项严格采用「**DSH 技术实现 → Binder 技术实现 → 外显描述（实际运行与用户/模型表现）**」三段式对照。

---

# 第一部分：基础技术架构对比（Foundation Architecture）

## F1. 运行时内核范式：Cordis 插件微内核 vs. Rust 静态状态机单体

### DSH 技术实现（`vendor/cordis/src/`、`docs/architecture.md`）
- **Everything-is-a-Plugin（无特权内核）**：基于自托管改造的 Cordis 微内核（`@deepseek-ai/cordis`），模型适配器、工具注册表、会话日志、沙箱、压缩、子代理乃至 Agent 主循环本身都是可替换插件。
- **核心原语**：
  - `Context`（`vendor/cordis/src/context.ts`）：基于 `Proxy` + `ReflectService` 的上下文对象，内置 `reflect` / `registry` / `events` / `logger` 四个根服务；支持零拷贝原型派生 `ctx.extend(meta)`、服务隔离域 `ctx.isolate(name, label?)` 与服务拦截 `ctx.intercept(name, config)`。
  - `Fiber` 生命周期（`vendor/cordis/src/fiber.ts`）：每次 `ctx.plugin()` / `ctx.inject(deps, fn)` 创建一个 `Fiber`（状态机：`PENDING → LOADING → ACTIVE | FAILED → UNLOADING → DISPOSED`）。`reflect.ts:locate()` 在读取 `ctx.<service>` 时强制校验 `inject` 声明与 `isolate` 边界，未声明即抛错。
  - **可逆资源效应 `ctx.effect()`**：所有监听、服务注册、条目挂载均绑定到当前 `Fiber`，支持同步/异步清理器与生成器；卸载时严格按 **LIFO 逆序**回收，并通过 `effectInertia` `WeakMap` 等待异步清理静默排空。
  - **五模态事件总线（`EventsService`）**：`emit`（同步广播）、`parallel`（并发 `allSettled`）、`serial`（串行首值熔断）、`bail`（同步熔断）、**`waterfall`（洋葱中间件，末尾 `next()` 续行，不调 `next()` 即拦截/否决）**。
- **Capability Seam（三元能力缝）**：所有能力强制拆分为 **Service Definition**（类型与事件契约） / **Service Provider**（具体实现，如 `dsh-fs-local` vs `dsh-fs-ssh`） / **Consumer**（仅依赖接口 key）。替换单个 Provider 即可让上层工具整体迁移（如本地→SSH 远程）。

### Binder 技术实现（`src-tauri/src/lib.rs`、`src-tauri/src/sm_events.rs`、`src-tauri/src/ag/turn.rs`）
- **静态编译单体 + 显式有限状态机**：无动态插件容器，所有模块静态编译进单一 Tauri 2 Rust 二进制。运行期全局状态极度收敛，由 `AppState`（`lib.rs:177-182`）仅持有 4 个受控共享容器：`db: Arc<Mutex<Connection>>`、`registry: CommandRegistry`、`assist_terminals`、`active_agent_turns`。
- **强类型显式状态机驱动**：控制流不靠动态注册的中间件链拼接，而是由编译期校验的枚举状态机严格把关：`SM-AG-01`（回合机）、`SM-AG-02`（工具循环机）、`SM-AG-03`（写作辅助机）、`SM-AG-04`（任务投影机）、`SM-DE-01`（Diff 审阅机）、`SM-WS-04`（资源操作机）。非法转移在 Rust 代码层直接被类型/分支拒绝。
- **单向状态广播（`sm_events.rs`）**：后端权威状态机完成转移并落库后，经 `sm:{machine_id}:state_changed` 广播 `SmStatePayload` 到前端 Zustand Store 做只读投影（`X-FORBID-007` 禁止前端另立可漂移业务态）。
- **静态治理替代动态 Seam**：通过 ADU/ADP、`@GOV` 代码块标注与 `governance:audit` 约束跨模块边界，运行时通过 `RuntimeProfile`（硬锁 `agent-edit-1.0`）失败关闭。

### 外显描述（实际表现对照）
- **扩展与组合能力**：DSH 可以在**不改一行内核代码**的情况下，通过增删插件或 YAML 配置把原生工具换成 PTC 代码执行器、把本地 FS 换成 SSH 远程执行、把 JSONL 换成 SQLite、甚至动态挂载实验性能力；Binder 新增/改造任何 Agent 能力都需要改 Rust 源码并重新编译发版，不支持运行时插拔。
- **确定性与防呆表现**：Binder 的状态机路径在编译期即闭合（例如 `Streaming` 结构上只能从 `GatePassed` 进入、`TerminalLatch` CAS 保证单终态），几乎不可能因“插件加载顺序错误或某中间件漏调 `next()`”导致状态撕裂；DSH 的中间件瀑布流灵活性极高，但强依赖启动审计（`auditStartupEntries`）与 100% 单元测试覆盖来防止组合失控。

---

## F2. 实例作用域与资源隔离：Per-Agent `Scope` vs. `AppState` 会话租约

### DSH 技术实现（`packages/core/scope/src/index.ts`、`store.ts`）
- **Per-Agent 独立世界**：`AgentLoop` 为每个 `ReactLoopAgent` 调用 `createScope(loopCtx, this)`，以 `Agent` 实例本身作为不透明 `ScopeKey` 生成子 `Fiber` 与标记上下文 `agent.ctx`。
- **双向作用域传播**：
  - **注册向下继承**：通过 `scopeParents: WeakMap` 建立父子链（`agent → preset → global`），`ScopedLayers`（被 `ToolRegistry`、`SystemPrompt` 复用）按远祖到自身逐层覆写合并（最近作用域胜出）。
  - **事件向上冒泡**：`scopeTarget(base, key)` 构造过滤器，子 Agent 触发的事件仅全局监听器与祖先作用域可见，兄弟/无关 Agent 不可见。
- **确定性清理**：调用 `agent.scope.dispose()` 通过 `quiesceFiber()` 等待 `fiber.inertia` 归零，自动 LIFO 卸载该 Agent 挂载的全部局部工具、提示词段、监听与 Preset 绑定。

### Binder 技术实现（`src-tauri/src/ag/turn_control.rs`、`capability_runtime.rs`）
- **会话级单槽位租约**：`AppState.active_agent_turns: HashMap<session_id, ActiveAgentTurn>` 为每个 `AgentSession` 维护唯一活跃回合槽位，通过 RAII `ActiveAgentTurnLease` 保证回合退出时自动释放，另通过 `AgentTurnEffectLease` 引用计数 `effects_in_flight` 追踪未决写副作用。
- **回合内不可变绑定**：单个 `AgentTurn` 冻结 `turn_id`、`workspace_id`、`model_binding`（`provider + model`）与单调递增的 `ExplicitEditTargetSet`；没有动态作用域树或嵌套子 Agent 隔离层。

### 外显描述（实际表现对照）
- **多实例并发表现**：DSH 可以同时在同一进程里跑 1 个主 Agent + 多个不同 Preset/工具集的子 Agent，互不污染提示词和工具列表，子 Agent 退出后资源零泄漏；Binder 在同一会话内严格保证**同一时刻只跑一个活跃回合**（防止多路并发写坏编辑器文档状态），跨会话也共享同一套静态编译的工具与提示词框架。

---

## F3. 状态与数据底座：Append-Only Event Sourcing + 增量 Projection vs. SQLite 关系表 + 三态模型

### DSH 技术实现（`packages/core/session/src/`、`session-projection/`、`session-projection-cache/`）
- **纯事件溯源（Event Sourcing）**：`Session` 是严格连续 `seq = 0, 1, 2...` 的不可变追加日志（format `v4`，支持 `v0→v4` 不可变代际迁移）。未知非 `ignorable` 事件在读取时直接拒读，防止静默丢状态。
- **Surface 遮蔽机制（Log vs. Model View 分离）**：
  - 全量事件中仅 5 类（`system/developer/user/assistant/tool/result`）构成模型可见面（`Surface`），其余（`turn/*`、`step/*`、`assistant/attempt`、`request/*`）仅落日志不入模型历史。
  - `surfaceOp: { op: 'replace', startSeq, endSeq }` 允许压缩/裁剪事件**遮蔽**旧区间而不删除历史日志；人类界面看 append 原始记录，模型请求看折叠后的 `surface.nodes`。`SurfaceManager` 与 `Session.deriveMessages()` 增量缓存，纯尾部追加仅 **O(新增节点)** 开销。
- **O(1) 增量 Projection + 持久化检查点**：
  - `SessionProjectionRegistry` 将 `inbox`、`modelSelection`、`tokenMeter`、`sandboxMode`、`plan`、`team` 等全部实现为纯同步折叠函数 `apply(state, event)`；无关事件返回原引用（`Object.is` 短路零开销），变化时经 Zod `viewSchema` 校验并推送 UI。
  - `SessionProjectionCache` 按 `writeEveryEvents: 200` / `writeIntervalMs: 5000` 及 `turn/end` 写后落盘，重启时用 `restoreFloor` 锚点仅重放尾部增量，列表页零全量扫盘。

### Binder 技术实现（`src-tauri/src/db/mod.rs`、`ag/history.rs`、`ag/blocks.rs`）
- **SQLite 混合关系存储**：单库 `workspace.db`（200 MiB 软上限）同时存放强结构化关系表（`agent_sessions`、`agent_turns`、`task_runs`、`decision_requests`、`task_preview_checkpoints`、`task_run_edit_targets`、`pending_diffs`、`workspace_operation_*`）与 append-only 事件表（`agent_turn_events`）及大载荷/写事实表（`agent_turn_payloads`）。
- **三态文档真相源（`DiskState` / `LogicalState` / `DisplayState`）**：文档内容并不以会话日志或磁盘为唯一真相——已打开文档在回合组装与工具读取时，通过 `ag_supply_context` 回调实时抓取前端 TipTap/ProseMirror 内存中的 `LogicalState`，未打开文档才退回读 `DiskState`。
- **按需投影**：`TaskRun`/`TaskPlan` 从 `agent_turn_events` 按需派生，无常驻内存增量 Projection 引擎，也无 Log/Surface 遮蔽分层（历史截断在每次组装 Prompt 时实时计算）。

### 外显描述（实际表现对照）
- **历史回溯与分支能力**：DSH 因为“模型可见 ⟺ 日志唯一真相”，天然支持**任意历史节点无损分叉（`buildForkSeed`）**、压缩不丢原记录、以及冷启动秒级恢复会话列表；Binder 无法从历史中间点分叉会话，历史裁剪是请求期临时行为。
- **实时文档一致性**：Binder 的三态模型让 Agent 永远看到用户**正在编辑器里敲了一半但还没按 Cmd+S 保存的最新内容**（`LogicalState`）；而 DSH 只认磁盘文件，如果用户编辑器里未保存，DSH 读到的是旧盘内容。

---

## F4. 装配与配置体系：声明式 Bundle / Patch / 热 Preset vs. 静态 Profile 门禁

### DSH 技术实现（`packages/bundle/`、`packages/boot/app-boot/`、`packages/preset/`）
- **多层 Patch 叠加**：按 `profile.bundles`（如 `dsh-base` + `web-app`/`headless`/`sdk-app`/`acp-app`）→ Profile `cordis.patch.yml` → Home Patch → CLI `--patch` 顺序组合插件树（支持 YAML `!!js` 条件表达式），启动前经 Schemastery 同步校验并由 `auditStartupEntries` 强审计缺失依赖。
- **引用计数常驻 Preset Generation**：`AgentPresetRegistry` 为每个 Preset 维护常驻 `Scope`（强制服务声明必须 `isolate`，`leakedServices()` 审计防根域泄漏）；热更新 Preset 时创建新 Generation，旧 Generation 等活跃 Agent 归零再销毁。

### Binder 技术实现（`src-tauri/src/ag/turn.rs`、`src/store/modelStore.ts`）
- **硬编码 Profile 白名单**：`ensure_runtime_profile()` 仅放行 `agent-edit-1.0`，其余（含 `build-1.0`）直接以 `AG_RUNTIME_PROFILE_UNSUPPORTED` 失败关闭。
- **能力槽位模型配置**：前端 `modelStore.ts` 仅允许用户在配置层面为 4 个固定能力槽位（`Autocomplete`、`InlineAssist`、`AgentEdit`、`BuildMode`）指定 Preset 或 BYOK 模型，不可增删工具或变更运行时拓扑。

### 外显描述（实际表现对照）
- **可定制性**：DSH 面向开发者/平台集成方，一条 `--patch` 就能开关 PTC、换模型适配器、挂载外部 Skill/MCP 或切换自定义 Persona Preset 且支持热重载；Binder 面向商业化终端写作用户，运行时行为高度封闭可控，避免用户配坏工具链或绕过安全边界。

---

## F5. 进程、通信与部署架构：Headless Core + 多端协议壳 vs. Tauri 双进程 + 云薄端网关

### DSH 技术实现（`packages/typert/`、`packages/api/`、`packages/host/`、`packages/sdk/`、`packages/acp/`）
- **Headless Core 复用**：CLI（`headless`）、Web GUI（`web-app`）、Electron Desktop、TS/Python SDK（`sdk-app`/`sdk-minimal`）、ACP 自动化协议（`acp-app`）全部运行同一套 Headless Agent Core，核心逻辑零重复。
- **Typert 类型图 RPC + 多协议桥接**：Web/Desktop 通过编译期生成的 Typert 元数据 + HTTP Unary RPC + WebSocket 多路复用流（`RemoteStreamMuxServer`）通信；SDK 使用行分隔 JSON-RPC over stdio；ACP 使用 `ndJsonStream` over stdio。模型调用由本地进程直连 DeepSeek / `pi-ai` 多厂商 API。

### Binder 技术实现（`src-tauri/src/lib.rs`、`src-tauri/src/ipc/`、`src-tauri/src/ent/gateway.rs`、`cloud/dev-gateway/`）
- **Tauri 2 本地双进程**：React WebView 前端通过白名单 `CommandRegistry` 调用 Rust 后端；回合流经 Tauri `Channel<AgTurnEvent>` 推送；状态机变更经 `sm:*` 事件广播。
- **商业化云薄端网关**：客户端**不集成任何 Provider SDK、不持有任何 API Key**（`X-FORBID-001`）；每次模型调用强制实时走 `POST /gate/check`（`SubscriptionGate`，禁止客户端缓存通过态 `X-FORBID-002`）→ `POST /invoke/stream`（`AiGateway` 统一 SSE、5s `event: progress` 保活、服务端 `kms.mjs` 信封加密代持 BYOK 密钥）。

### 外显描述（实际表现对照）
- **形态与商业安全**：DSH 天生适合作为底座嵌入 IDE、CI、Python 脚本、Web 与桌面端，但客户端直持 API Key 不具备商业 SaaS 订阅硬门禁；Binder 聚焦单一桌面端形态，通过云薄端架构把计费门禁与密钥安全做到了客户端不可绕过的级别（代价是离线时仅本地编辑可用，所有 AI 能力必须联网过 Gate）。

---

# 第二部分：层 B 各功能模块逐项技术对比（含外显描述）

> 严格限定在 **层 B（纯 Agent 内核）** 的 6 个对称功能模块，剔除 Binder 的编辑器/预览/工作台壳与 DSH 的 Web/CLI 壳。

---

## B1. 回合与循环引擎（Turn & Loop Runtime）

### 1.1 状态机、输入调度与中断/取消

- **DSH 技术实现**（`packages/core/agent-loop/src/agent.ts`, `inbox.ts`, `packages/core/session/src/repair.ts`）
  - 三态驱动：`idle` / `maintenance` / `running`。
  - **双队列持久化 Inbox**：`steer()` → `next-step`（唤醒）、`followup()` → `next-turn`（唤醒）、`inject()` → `next-step`（不唤醒），全部写入 `agent/inbox/spliced`。
  - 取消经 `AbortController` 区分 `user`/`parent`/`disposed`/`hook` 4 类原因；流中断通过 `live.interruptedBlocks()` 保留非空文本/思考并剥离 `tool-call` 写入 `assistant/message (interrupted: true)`；工具中断等待运行中工具 `Promise.allSettled` 排空并覆写为 `TOOL_ABORTED`，未启动工具补写 `TOOL_ABORTED_BEFORE_DISPATCH`。
- **Binder 技术实现**（`src-tauri/src/ag/turn.rs`, `turn_control.rs`, `cancel_settlement.rs`, `src/components/ag/Composer.tsx`）
  - 显式状态机 `SM-AG-01`（`Idle → Assembling → AwaitingClarification/AwaitingDecision/AwaitingGate → Streaming → Finalizing → Completed|Cancelled|Denied|TurnError`）+ `SM-AG-02` 工具循环机 + `TerminalLatch` CAS 单终态锁。
  - 无运行中队列：单会话仅允许 1 个 `ActiveAgentTurn`；澄清/决策通过内存 `AgentTurnRuntimeCheckpoint` 挂起并复用同一 `turn_id` 恢复。
  - 取消由 `ag_cancel_turn` 置 `AtomicBool` + `AbortHandle::abort()`，网关同步监听 `res.once('close')` 中止上游请求；写能力通过 `AgentTurnEffectLease` 持续结算 `Settled` 事实，期间新回合被 `AG_EFFECT_PENDING` 阻断。
- **外显描述（实际表现）**
  - **运行中追问/纠偏**：DSH 发 `steer` 不打断当前步而在下一步平滑切入，发 `followup` 自动排到下一轮；Binder 界面发送按钮变「停止」，若在输入框按 **Enter 会直接强杀当前回合**并开新回合（若写能力仍在结算则报 `AG_EFFECT_PENDING` 拦截）。
  - **等待人工输入**：Binder 在等待决策时**硬锁死输入框**并弹横幅逼用户先裁决；等待澄清时保持输入可用且锁定原模型。DSH 则通过交互弹窗阻塞对应工具。
  - **点击取消**：双方在流式中取消都会**保留已输出的半截文字**；但在工具执行中取消时，DSH 会等工具排空并落完整中止日志，Binder 只读工具 20ms 内直接丢弃迟到结果、写工具则锁住后续写入防双写。

### 1.2 协议纠偏、截断处理与死循环防呆

- **DSH 技术实现**（`packages/llm/llm/src/assembler.ts`, `packages/guard/repeat-tool-reminder/`, `timeout-policy/`）
  - `finish.kind === 'max-tokens'` 时 `BlockAssembler` 自动剥离全部 `tool-call` 块并设粘性终态 `max-tokens`（同步停掉 `goal` 自动续跑）。
  - `repeat-tool-reminder` 在 `tools/post-execute` 统计连续相同 `(toolName, canonicalArgs)` 次数（阈值 **`[3, 5, 8]`**），注入提醒文本（含 500 字符参数预览），**仅建议不阻断**。
  - `timeout-policy` 按工具自身 `timeoutMs` 设超时（无全局默认，如 bash 60s），到期返 `TOOL_TIMEOUT`。
- **Binder 技术实现**（`src-tauri/src/ag/model_output.rs`, `turn_tool_loop.rs`, `turn_prompt.rs`）
  - `ModelOutputDecoder` 缓冲 `<binder-turn-control>`（上限 16,000 字符），解析校验通过后才放出可见正文。协议损坏且未出字时静默注入 `protocol_correction` 重试（无固定次数上限，受 Prompt 预算兜底）；若已出字则直接 `TurnError`；若本回合已有非只读调用则升级 `protocol_correction_final_only` → `tools_frozen = true`（`tools = []`）。
  - 长度截断且未出字时自动重试 1 次并注入 `[LENGTH RETRY — DATA ONLY]`（限 ≤ 6 块 / ~1500 字）。
  - `RoundState.failed_read_signatures` 对失败只读调用按 `tool:code:sha256(params)` 去重，**第 2 次相同失败**立即以 `AG_TOOL_REPEATED_FAILURE` 拒掉同批后续调用，并置 `read_failure_final_only` → `tools_frozen = true`。
- **外显描述（实际表现）**
  - **模型输出损坏/截断**：DSH 绝不执行截断的半个工具调用；Binder 额外保证了用户气泡里**永远不会闪现乱码控制 JSON**，后台静默纠偏。
  - **防死循环**：Binder 对“反复报错的只读调用”极其果断——**第 2 次撞墙就直接没收所有工具逼模型交差**，绝不浪费钱空转；DSH 在第 3/5/8 次只给模型写提醒信，若模型执迷不悟仍可能继续空转。

---

## B2. 上下文管理、Token 预算与压缩（Context, Budget & Compaction）

### 2.1 Prompt 分层、KV-Cache 稳定度与 Token 计量

- **DSH 技术实现**（`packages/core/system-prompt/`, `agent-loop/src/runtime-context.ts`, `packages/llm/token-meter/`）
  - **KV-Cache 优先结构**：静态 System Prompt 固定排布在节点 0（`SECTION_ORDERS`）；易变运行态（cwd/sandbox/approval/时间）剥离为独立 `user/message (runtime-context)`，仅 JSON 深度比对变化时才追加新快照；Plan Mode 切换不增删工具表；支持 `in-history` 追加 system 更新。
  - `TokenMeter` 单例采用「Provider 真实 `TokenUsage` 锚定 + `ceil(chars/4)` 增量差值」混合计量，精确追踪 `cacheReadTokens` / `cacheWriteTokens` 与视觉 Token，并提供 `contextPressure` 实时投影。
- **Binder 技术实现**（`src-tauri/src/ag/prompt_runtime.rs`, `context.rs`, `turn_prompt.rs`, `tool_registry.rs`）
  - **安全信任分层（`PromptPackageV2`）**：固定 9 层顺序 + `PromptDataEnvelopeV1`（10 种来源类型 × 4 级信任度 `CurrentFact`/`RuntimeObservation`/`UserProvidedData`/`HistoricalData` + `content_hash`）。
  - **动态工具收窄**：回合中途拿到模型 `editGranularity` 后会改写 `tools` 数组（如 `MicroEdit` 仅保留 5 个工具，`tools_frozen` 置 `[]`）。
  - Token 估算采用全量序列化 `messages + tools` 后 `ceil(chars / 4)`；硬预算：常规模型 **48,000**（输入 39,808 / 输出 8,192），`deepseek-flash` **147,456**（输入 131,072 / 输出 16,384）。
- **外显描述（实际表现）**
  - **成本与延迟**：DSH 多轮对话前缀几乎字节级不变，Provider KV-Cache 命中率高、首字更快更省钱；Binder 中途动态删减 `tools` 数组会击穿 Prefix Cache，但换来了更低的工具误选率与更强的防 Prompt Injection 指令/数据隔离。

### 2.2 长上下文压缩、长文档门禁与证据校验

- **DSH 技术实现**（`packages/compaction/compaction-{tool-result-pruner,image-offload,basic}/`）
  - **三层自动压缩管线**：
    1. `compaction-tool-result-pruner`（无模型）：超 **8,192 字符**的旧 `tool/result` 自动保留头 4,096 + 尾 1,024 字符并记影子价格；
    2. `compaction-image-offload`：遇 `IMAGE_OFFLOAD_REQUIRED` 自动将最老图片标 `offloaded: true` 并免费重试；
    3. `compaction-basic`：总 Token 达 `min(80% 窗口, 预算 - 65,536)` 或真撞 `CONTEXT_WINDOW_EXCEEDED`（允许 1 次溢出重试）时，复用原前缀调用 LLM 生成 8 段式摘要替换前序历史（保留尾部 16% 预算），另支持手动 `/compact`。
- **Binder 技术实现**（`src-tauri/src/ag/context.rs`, `prompt_runtime.rs`, `turn_tool_dispatch.rs`, `tool_exec.rs`）
  - **无 LLM 摘要压缩**：`select_recent_history` 按 `turn_id` 反向滑窗丢弃最老轮；若最新单轮也超限，**用户约束优先占配额**（头尾各半原文摘录 + sha256），绝不出现无提问的孤立助手回答；P0 必选内容超预算则在 Gate 前直接硬失败 **`AG_PROMPT_BUDGET_EXCEEDED`**。
  - **Outline-First 硬门**：当前文档 > **16,000 字符**时仅注入 ≤ 80 个标题大纲并置 `requires_read_before_edit = true`；模型未先调 `read_doc`/`list_blocks` 就调 `propose_edit` 会被拒掉报 `AG_CURRENT_DOC_READ_REQUIRED`（已验证选区微编辑豁免）。
  - **`EvidenceLedgerV1` / `ProjectReportV2`**：`Finalizing` 阶段核验模型结论引用的 `evidence_id` 是否真实存在于只读工具账本且具正文覆盖，否则剥离 `findings` 并降级至 `uncertainties`。
- **外显描述（实际表现）**
  - **长会话续航**：DSH 聊几十轮、读大量文件几乎**不会撞上下文上限断链**，后台静默裁剪+摘要自动救场；Binder 在单轮重负载（大引用+多轮工具结果）下容易直接撞 `AG_PROMPT_BUDGET_EXCEEDED` 报错中断，需用户重开会话或精简引用。
  - **长文档准确度与防幻觉**：Binder 在长文档上能硬拦截模型“不读正文就盲改”，且能自动把分析报告里瞎编证据的结论降级标为不确定项；DSH 无内置此类硬校验。

---

## B3. 工具调度管道与输出治理（Tool Pipeline & Spill）

### 3.1 调度并发模型与执行器

- **DSH 技术实现**（`packages/core/tools/src/batch.ts`, `pipeline.ts`, `packages/core/tool-executor-ptc/`）
  - **Fail-Closed 滚动并发池**：`DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10`，仅显式声明 `isConcurrencySafe(args) === true` 的调用并发执行，其余自动形成独占屏障；`prepare`（审批/钩子）与 `complete`（日志提交）严格保持模型原始顺序。
  - **双执行器可插拔**：默认 `native` JSON Schema；可选 **`tool-executor-ptc`**（只暴露 `run_code`，把全部工具渲染为 TS SDK 注入 Prompt，模型在沙箱 Node VM 写程序批量调工具，限制 10 并发、1024 次/分钟，跨调用保留变量状态，嵌套调用复用同一安全管线）。
- **Binder 技术实现**（`src-tauri/src/ag/tool_registry.rs`, `tool_exec.rs`, `model_output.rs`, `capability_runtime.rs`）
  - 支持 `native-business-tool-v1` 与 `binder-tool-batch-v1`（单批 ≤ 16 个），但批内**严格串行**循环，且硬禁止多工具批次中混入任何非 `ReadOnly` 工具（违者整批拒掉 `direct/batch_dependency_unsupported`）。无 PTC。
  - 统一 **30s** `spawn_blocking` 超时（20ms 轮询）；参数硬限 **≤ 1 MiB、嵌套 ≤ 32 层**。写/控制能力前置落盘 `CapabilityExecutionFactV1 (Started → Settled)`；超时或结果未知时以 `AG_CAPABILITY_TIMEOUT` 终止回合，并用 **`AG_EFFECT_PENDING` 锁死整个工作区后续写入**直至人工核对。
- **外显描述（实际表现）**
  - **多工具吞吐速度**：一轮发出 5 个读 + 1 个写 + 2 个读时，DSH 并发跑完 5 读 → 独占跑 1 写 → 并发跑 2 读，耗时大幅缩短（开启 PTC 后更可用一段脚本扫 50 个文件只带回 10 行结果）；Binder 遇到读写混批直接整批拒掉纠偏，纯读也只能一个个排队串行。
  - **写安全兜底**：Binder 的 `CapabilityExecutionFactV1` + `AG_EFFECT_PENDING` 极端保守——一旦写操作超时状态不明，宁可锁住工作区后续写入也绝不冒险重放；DSH 超时后仅返回错误文本交由模型决定是否重试。

### 3.2 超大输出治理（Spill vs. 分页/硬拒）

- **DSH 技术实现**（`packages/spill/spill-policy/src/index.ts`）
  - `maxInlineTokens = 12,500`（豁免 `read` 工具）；超限时完整内容落盘至 `spill-local`（`<toolName>.txt`），向模型返回首尾预览 + `[...]` + 文件路径与取回提示。
- **Binder 技术实现**（`src-tauri/src/ag/tool_exec.rs`）
  - 硬上限 **`TOOL_RESULT_MAX_SERIALIZED_CHARS = 12,000` 字符**。`read_doc(view="text")` 通过二分查找切出最大合法 JSON 并附带 `has_more` + `next_cursor`；其他结构化读工具超限则整条拒掉报 `AG_TOOL_RESULT_TOO_LARGE`。
- **外显描述（实际表现）**
  - DSH 工具返回 50KB 日志/文件时**不丢数据也不报错**，模型先看头尾、需要中间再去读落盘文件；Binder 读正文靠模型多轮翻页（精准但多花轮次），搜文本或列块若超 12K 则直接报错要求模型缩小范围重查。

---

## B4. 授权、权限与安全策略（Authorization & Policy）

- **DSH 技术实现**（`packages/sandbox/sandbox-policy/`, `packages/interaction/{user-approval,permission-presets}/`, `packages/experimental/auto-review/`）
  - **双正交策略旋钮**：`SandboxMode`（`read-only`/`workspace-write`/`danger-full-access`）× `ApprovalPolicy`（`ask`/`never`），映射为 3 个基础预设；`ask` 走 `approval/request` 瀑布流（无 UI 回答器时 Fail-Closed 返 `APPROVAL_UNAVAILABLE`），`never` 直接静默拒掉（`APPROVAL_REJECTED`）。每次放行仅 `allowed-once`。
  - **实验态 LLM `auto-review`（`auto` 预设）**：在 `tools/pre-execute` 用 `temperature: 0` 审阅模型做三级风险判定（`low` 放行 / `medium` 需明确用户授权否则拒 / `high` 绝对拒）；`ask` 下拒绝自动升级给人工审批，`never` 下终拒 `AUTO_REVIEW_DENIED`。
- **Binder 技术实现**（`src-tauri/src/ag/target_set.rs`, `tool_registry.rs`, `task.rs`, `src/components/ag/DecisionBar.tsx`）
  - **三层细粒度强门禁**：
    1. `IntentResultV2` 严禁授权；
    2. `ExplicitEditTargetSet` 单调白名单（仅当前文档 / 显式 `@mention` / 已确认 `scope` 决策 / `CreateDocumentBundle` 可入集；只读检索结果绝不自动获权）；
    3. **`CapabilityGrantV2`**：区分 `prompt_manifest` / 单次即焚 `tool_call`（校验前即刻消耗，防重放）/ 绑定已确认 `decision_request_id` 的 `runtime_effect`。
  - `DecisionRequest`（`permission` / `plan_choice` / `scope` / `manual_confirm`）：在 `DecisionBar` 展示影响面；确认 `scope` 在同一 SQLite 事务内将目标加入 `ExplicitEditTargetSet` 并自动续跑同一 `turnId`；点击取消也会恢复同一 `turnId` 让模型体面收尾。
- **外显描述（实际表现）**
  - DSH 在 `workspace-write` 下工作区内文件修改顺滑无阻，高危动作或 `auto` 审阅拦截时才弹窗审批，适合高频编码自动化；Binder 则贯彻“**读了不等于能改**”——模型搜出另一个文件有错后直接改会被当场打回，并被引导弹出 `scope` 授权卡片，用户点「确认并继续」才放行，且文档内容改完仍需走 `DiffCard` 审阅，安全性极高但交互摩擦大于 DSH。

---

## B5. 规划、任务编排与多代理协同（Planning & Orchestration）

- **DSH 技术实现**（`packages/{plan,todo,goal,schedule,subagent,team,workflow}/`）
  - **规划与长程驱动**：`plan-mode`（`/plan` 进入，渐进披露 `exit_plan_mode` 走 `Approve`/`Keep planning` 审批，靠提示词约束而非隐藏工具保 KV-Cache）+ `todo_write` + `goal-round-driver`（空闲且无竞态输入时自动 `followup` 续跑直至达 `maxGoalRounds`）+ `schedule`。
  - **多 Agent 与工作流**：
    - `subagent`：`spawn`（全新上下文）与 `fork`（拷贝父已完成回合前缀复用 KV-Cache），默认 `maxDepth = 1`、`maxActiveSubagents = 8`，异步完成后自动投递结果唤醒父代理；另抽象了 `dsh-sdk`/`acp`/`claude-code`/`codex`/`oar` 外部代理。
    - `agent-team`：根会话托管 256 任务 CAS DAG 共享任务板（防环、防陈旧修订）。
    - `workflow-ptc`：沙箱脚本编排 `agent()`/`parallel()`/`pipeline()`（并发 ≤ 16、总 Agent ≤ 1000、单调用 ≤ 4096 项）。
- **Binder 技术实现**（`src-tauri/src/ag/task.rs`, `task_runtime.rs`, `src/components/ag/{TaskRunDock,PlanCard}.tsx`, `src-tauri/src/cbt/`）
  - **按需只读投影**：仅当路线 ≥ 3 步、≥ 2 目标、含确认点、或触发 `propose_edit`/`DecisionRequest` 时创建 `TaskRun`（`SM-AG-04`）；`TaskRunDock` / `PlanCard` 仅做事件只读投影，**严禁静态计划反向调度模型**。
  - **分段编辑检查点**：`task_preview_checkpoints` + `ag_ack_preview`（15s 超时）强校验 `sessionVersion` + `contentHash` 与 `pending_diffs.status == 'pending'`；`propose_edit` 成功后通过 `post_propose_edit` 刷新快照在同一回合继续下一轮。
  - **多代理与构建空白**：无 Subagent/Team/Workflow；`src-tauri/src/cbt/` 仅有未接线的库级状态机，前端 `Composer` 强锁 `EditMode`。
- **外显描述（实际表现）**
  - **简单问答**：Binder 界面零冗余（不建 `TaskRun`）；复杂任务顶部出现可折叠进度条与「待裁决 N」跳转按钮；若多段编辑中途用户手改了文档或拒了前一张卡，系统立刻用 `AG_PREVIEW_CONTINUATION_STALE` / `AG_PREVIEW_ACK_REJECTED` 拦停，防止在过期版本上盲续。
  - **复杂大任务与并行拆解**：DSH 支持 `/plan` 先审方案再干活、`/goal` 无人值守多轮推进、并发派发多个子代理分头调研/协作；Binder 目前只能在单个线性上下文里串行硬扛，尚无多代理隔离与并行能力。

---

## B6. 模型抽象、重试、持久化与回放（Model, Retry, Persistence & Replay）

### 6.1 模型适配、思考链与网络重试

- **DSH 技术实现**（`packages/llm/{llm,llm-deepseek,llm-pi-ai,llm-retry}/`）
  - 插件化 `LlmAdapter`（原生 DeepSeek + `pi-ai` 多厂商）；思考链作为一等公民流式呈现，且 `replayState` 签名持久化（跨模型自动降级不报错）。
  - `llm-retry` 默认 `maxRetries = 5`（500ms 起始指数退避、上限 10s、±10% 抖动、尊重 `Retry-After`），覆盖 `EMPTY_RESPONSE / RATE_LIMIT / SERVER / TIMEOUT / TRANSPORT`，支持 `always` 无限重试模式，写入 `llm/retry` 事件。
- **Binder 技术实现**（`src-tauri/src/ent/gateway.rs`, `cloud/dev-gateway/{server,providers}.mjs`, `turn_tool_loop.rs`）
  - 每次模型调用（含多轮工具循环中的每一轮）前必经实时 `POST /gate/check`（15s 超时；401 清令牌重试 1 次仍失败则 `AG_GATE_DENIED`）。回合内锁定模型（续行切模型报 `AG_MODEL_BINDING_MISMATCH`）；不可用时明示 `AG_MODEL_UNAVAILABLE` 不静默降级。
  - 网关层吞掉所有 `reasoning_content` / `thinking_delta` 仅每 5s 发空心跳保活，`deepseek-flash` 显式设 `thinking: { type: 'disabled' }`。
  - 重试极度克制：网关 TCP 建连重试 1 次（300ms）；客户端流式最多重试 **1 次**（仅限未出字且流超时/流错/长度截断）；**HTTP 429 与 5xx 不自动重试**。
- **外显描述（实际表现）**
  - **抗网络波动**：DSH 遇 429 限流或 502/503 自动退避重试 5 次并展示倒计时，用户几乎无感跨过抖动；Binder 遇 429/5xx 直接报错气泡需手动点重试。
  - **思考过程与计费安全**：DSH 用户能看到完整推理链且可自由换模型续聊；Binder 对用户完全隐藏内部推理（界面简洁但难凭思考链排查卡顿），且多轮中途断网或订阅过期会在下一轮 Gate 处精准拦截（已产生的 Diff 与结果保留）。

### 6.2 持久化、崩溃恢复与回放测试

- **DSH 技术实现**（`packages/session/session-persistence-jsonl/`, `session-checkpoint-policy/`, `packages/core/session/src/fork.ts`, `packages/test-support/llm-replay/`）
  - **3 个同步刷盘点**（`llm/stream`、顶层 `tools/execute`、`agent/pre-step`）写入 Zstd 压缩 JSONL；崩后截断损坏尾部帧，自动补写 `TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED` + `turn/end { interrupted }`。
  - 支持 `buildForkSeed` 任意节点分叉；内置 **`llm-replay` 无密钥录制回放**（直接从录制日志回放多代理父子会话，支持 `chunks`/`throw`/`hang` 故障注入），配合全仓 **100% 单元测试覆盖率门禁**。
- **Binder 技术实现**（`src-tauri/src/lib.rs:475-501`, `ag/history.rs`, `ag/dev_log.rs`, `src-tauri/src/ipc/mod.rs`）
  - SQLite 持久化；启动时在恢复工作区前强制执行 3 步清扫：① 过期所有残留 `pending_diffs`；② 自动取消待决 `decision_requests`、将未终结 `task_runs` 标 `interrupted`、草稿回合写 `turn_restart_interrupted`；③ 中断未终结工作区操作计划。
  - Debug 构建写双轨 `trace.jsonl` + 可选 `model-io.jsonl`，错误附带 `AgentFailureDiagnostic`（`rootCauseStatus` 恒为 `"unknown"`）；强状态机单测（`ag` Rust 测试 27K 行 > 生产 21K 行），尚缺录制会话回放框架。
- **外显描述（实际表现）**
  - **强杀进程重启后**：DSH 自动修补闭合日志，用户打开会话可**无缝接着聊**，模型也会被明确告知上次哪些工具结果未知需先核查；Binder 则执行**安全清场**（未处理 `DiffCard` 自动过期、弹窗取消、`TaskRunDock` 标「已中断 · 需要重新计划」），确保绝不带着脏状态误操作，但无法热续跑。
  - **工程可测试性**：DSH 的 `llm-replay` 让复杂多轮与子代理回归测试成本极低；Binder 目前主要靠手写 mock 状态机单测覆盖核心不变量。

---

# 第三部分：技术定位总览与演进优先级

| 架构/模块维度 | DSH 核心优势 | Binder 核心优势 | 对 Binder 的直接演进启示 |
|---|---|---|---|
| **基础架构（F1–F5）** | Cordis 微内核 + Capability Seam + Event Sourcing 增量投影 + 多端 Headless 复用 | Rust 编译期状态机确定性 + 三态文档一致性 + 云薄端零密钥商业门禁 | 不必照搬动态插件微内核，但应在 `src-tauri/src/ag/` 内显式拆清「层 B 通用内核」与「层 C 写作工具适配」边界 |
| **B1 回合与循环** | 双队列 Inbox (`steer`/`followup`) + 流/工具全量自愈 | 控制块缓冲零乱码 + 第 2 次读失败硬没收工具防死循环 | 可评估引入轻量 `followup` 排队与 429/5xx 有限指数退避重试 |
| **B2 上下文与压缩** | KV-Cache 优先组织 + `TokenMeter` + 三层自动压缩 | `PromptDataEnvelopeV1` 信任隔离 + Outline-First + `EvidenceLedger` 防幻觉 | **P0 借鉴项**：引入「旧工具结果确定性裁剪 → LLM 摘要压缩」与 KV-Cache 稳定前缀，直接提升长文档续航并降低云网关成本 |
| **B3 工具管道** | Fail-Closed 10 路只读并发池 + 12.5K Spill 落盘 + PTC | `CapabilityExecutionFactV1` + `AG_EFFECT_PENDING` 全局写防重放 | **P0 借鉴项**：为 `ReadOnly` 工具引入受控并发池（保留写工具独占屏障），并在超大读结果上引入 Spill 机制 |
| **B4 授权安全** | OS 进程沙箱 + `auto-review` LLM 三级风险审阅 | `ExplicitEditTargetSet` + 单次即焚 `CapabilityGrantV2` + 前置/后置双裁决 | **绝对护城河，完整保留** |
| **B5 规划与多代理** | Plan Mode + Goal 驱动 + `spawn`/`fork` 子代理 + Team/Workflow | 轻量按需 `TaskRun` + 分段预览哈希校验防盲续 | 为未来重启 `BuildMode`（`CBT`）提前设计基于隔离上下文的 Subagent/Workflow Seam |
| **B6 模型与回放** | `replayState` 跨模型兼容 + 无损分叉 + `llm-replay` 录制回放 | 实时 `SubscriptionGate` + 显式失败关闭 + 启动安全清场 | **P1 借鉴项**：建设基于 `model-io.jsonl` 的无密钥录制回放测试夹具，降低多轮编辑回归成本 |
