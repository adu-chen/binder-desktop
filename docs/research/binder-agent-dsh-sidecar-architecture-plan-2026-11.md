# Binder 专用 Agent 完整技术方案（v2.0 · 基于 DeepSeekHarness 裁剪固化 · 路线 A Sidecar）

- **文档定位**：Binder 专用 Agent 完整架构设计方案（L4 方案定稿，抛开现有 `src-tauri/src/ag/` 实现包袱，以 DSH 为内核母体，严格对齐 Binder 权威需求 `REQ-CORE-*` / `REQ-AG-*` / `APC`，并吸收多模态复杂文档、文字心智、HTML/Word 排版、定向拓权及 50 万字长篇演进的全部架构考量）
- **版本与日期**：v2.0 · 2026-11-22
- **适用阶段**：Binder Agent 1.0（`agent-edit-1.0`）完整闭环，并预留 P1 受控能力与 P2 `BuildMode`（`CBT`）平滑演进槽位

---

## §1 方案总览与已拍板的核心决策

### 1.1 一句话定位

将 DeepSeekHarness（DSH）中约 70% 面向“通用编程 / 操作系统自动化”的包物理裁剪，**只保留并固化其经过验证的 Agent 运行时黄金内核**，打包为随 Binder 桌面端启动的 **本地 Sidecar 引擎**；在其标准能力缝（Capability Seam）上接入 Binder 的**三态文档世界、统一异构对象协议、写作心智增强、细粒度授权、人机共审（`DE`/`WS`）与云薄端商业门禁（`SubscriptionGate`/`AiGateway`）**。

### 1.2 已拍板与确认的 5 项核心架构原则

1. **运行时形态（路线 A）**：直接改造 DSH TypeScript/Node 源码，打包为 Tauri `externalBin` 伴生进程（Sidecar），通过本地双向 NDJSON-RPC over stdio 与 Rust 桌面宿主通信；Sidecar 零明文令牌、零直连磁盘文档、独占 `agent_sessions.db`。
2. **运行中输入策略（采用 DSH）**：支持 `steer`（不打断当前步、下一步平滑切入）与 `followup`（当前回合结束后自动开启下一回合）；等待 `DecisionRequest` 人工裁决时暂停唤醒。
3. **固定工具表保 KV-Cache**：不在回合中途动态删减 `tools` 定义数组，保持系统提示词与工具表前缀字节级稳定；细粒度拦截全部交给 `tools/pre-execute` 守卫。
4. **“写作优先”的内核定向增强**：针对文档无显性锚点、人类高频共编、复杂异构元素（文字/图片/表格/图表/公式/HTML 脚本动画）、多模态与排版自检，在内核中补齐 **文脉约束钉板、共享前缀无工具流式起草原语、多模态 `tool/result`、宿主排版诊断槽（`hostDiagnostics`）与统一对象协议**。
5. **不做 Coding，但支持写作域内扩展与 P2 长篇演进**：绝不开放本地 Shell；HTML 脚本/演示走受控前端沙箱预览；工作区外访问走显式定向只读拓权；50 万字长篇小说等超长程创作通过 P2 `BuildMode` 激活预留的 `Subagent` + `TeamTaskBoard` + 结构化状态账本承接。

### 1.3 全景架构图

```mermaid
flowchart TB
    subgraph UI["Binder 前端（React + TipTap · WebView）"]
        EDUI["编辑器 ED (LogicalState / Block-ID / 绿色审阅层 / HTML 演示沙箱)"]
        AGUI["代理面板 AG (流式消息 / TaskRunDock / DecisionBar / DiffCard)"]
        ASUI["轻量浮层 (Autocomplete ⌘J / InlineAssist ⌘K)"]
    end

    subgraph RustHost["Binder Rust 桌面宿主（Tauri 2 主进程）"]
        IPC["IPC 路由与状态机广播 (sm:* / Channel)"]
        DE["DE Diff Edit (ChangeProposal → PendingDiff / 局部重锚)"]
        WS["WS 工作台 (DiskState / WorkspaceOperationPlan / Timeline / 定向只读外设白名单)"]
        DOC["DOC 原生 OOXML / BDocx / documentLayout 分页诊断引擎"]
        REF["REF 引用、文档节意索引与显式记忆 (Data-Only)"]
        ENT["ENT 门禁与令牌托管 (系统钥匙串 SessionToken / 网关代理)"]
        SIDECAR_MGR["Sidecar 进程管家 (拉起 / 心跳 / 崩溃自愈 / 优雅退出)"]
    end

    subgraph Sidecar["Binder Agent Harness（冻结版 DSH · Node/TS Sidecar 进程）"]
        subgraph FastLane["M10 轻量写作旁路"]
            ASSIST["Autocomplete / InlineAssist (直连网关, 不进主循环与会话日志)"]
        end

        subgraph Kernel["M1–M5 固化后的 DSH 黄金内核"]
            M1["M1 冻结微内核 (Cordis Core · 单一 Profile: agent-edit-1.0)"]
            M2["M2 回合与双队列引擎 (ReactLoopAgent + Scope + steer/followup + 共享前缀流式起草)"]
            M3["M3 事件溯源与投影 (SQLite Log + Surface 遮蔽 + O(1) Projection + 裁决反馈)"]
            M4["M4 上下文与保真压缩 (KV-Cache 前缀 + 文脉钉板 + 节意地图 + 两级多模态 + 三层压缩)"]
            M5["M5 工具管道与治理 (Fail-Closed 只读并发 / 写入屏障 / 12.5K Spill / 多模态结果 + 诊断槽)"]
            M11["M11 P1/P2 休眠预留槽 (BuildMode: Subagent + TeamTaskBoard + 受控 Goal + 故事状态账本)"]
        end

        subgraph Seams["M6–M9 四条 Binder 专属 Capability Seam"]
            M6["M6 授权安全缝 (TargetSet / 单次 Grant / Decision / 写锁 / 定向外部只读拓权)"]
            M7["M7 写作与排版守卫缝 (Outline-First / 2次读失败熔断 / EvidenceLedger / 两层审校)"]
            M8["M8 宿主桥接与统一对象工具集 (统一 Block 骨架 / inspect_object / 泛化对象能力清单)"]
            M9["M9 云薄端网关缝 (实时 Gate + SSE + 有限退避重试 + 内部杂活低价模型路由)"]
        end
    end

    subgraph Cloud["Binder 云薄端（服务端硬边界）"]
        GW["SubscriptionGate + AiGateway + 服务端 BYOK KMS"]
    end

    UI <--> IPC
    IPC <--> DE
    IPC <--> WS
    IPC <--> DOC
    IPC <--> REF
    IPC <--> ENT
    IPC <--> SIDECAR_MGR

    SIDECAR_MGR <== "本地 NDJSON-RPC (stdio)" ==> M1
    SIDECAR_MGR <== "轻量调用" ==> ASSIST

    M2 <--> M3
    M2 <--> M4
    M2 <--> M5
    M5 <--> M6
    M5 <--> M7
    M6 <--> M8
    M8 <== "宿主能力回调" ==> SIDECAR_MGR
    M2 --> M9
    ASSIST --> M9
    M9 <== "经 Rust ENT 代理 (Sidecar 零明文令牌)" ==> ENT
    ENT <--> GW
```

---

## §2 物理形态、进程拓扑与跨进程协议（路线 A 专项）

### 2.1 打包与进程生命周期

- **独立打包分发**：裁剪后的 Binder Agent Harness 通过 `tsdown` 打包，与精简 Node.js（或 Bun）运行时一起注册为 Tauri `externalBin`（`binder-agent-sidecar`），随 macOS DMG 签名公证分发，**零用户环境依赖**。
- **进程管家（Rust `SidecarManager`）**：
  - **拉起与握手**：打开工作区后拉起单个 Sidecar 进程，校验版本号与 `agent-edit-1.0` profile。
  - **心跳与崩溃自愈**：每 10 秒 `ping`；若 Sidecar 崩溃，Rust 宿主自动清扫未决交互态并标 `interrupted`，按退避策略自动拉起新进程，绝不拖垮编辑器。
  - **优雅退出**：收到主窗口关闭 / Cmd+Q 时下发 `shutdown`，Sidecar 按 LIFO 逆序卸载 `Fiber` 并刷盘检查点后退出（3 秒超时强杀）。

### 2.2 双向通信协议（NDJSON-RPC over stdio）

零端口占用、零本地防火墙弹窗、零本机跨进程嗅探风险：

| 方向 | 核心方法族 | 自然说明 |
|---|---|---|
| **Host → Sidecar**（控制面） | `session.create / resume / fork / delete / compact`<br>`turn.send / steer / followup / cancel`<br>`decision.resolve`（confirm / cancel，含定向外部目录授权结果）<br>`adjudication.feedback`（DiffCard 接受/拒绝/人工微调回执）<br>`assist.request / cancel` | 前端所有用户动作与编辑器反馈，经 Rust 校验后发往 Sidecar。 |
| **Sidecar → Host**（数据与副作用面） | `host.read_doc / list_workspace / search_workspace / read_doc_map`<br>`host.inspect_object / inspect_visual_page`<br>`host.propose_diff`（交 `DE`，返回 Diff + `hostDiagnostics`）<br>`host.plan_workspace_op / execute_workspace_op`（交 `WS`）<br>`host.request_external_scope`（触发 macOS 原生定向只读授权）<br>`host.gate_and_stream`（经 `ENT` 代理实时过 Gate 并透传 SSE） | **铁律**：Sidecar 自身**不碰磁盘用户目录、不持有 `SessionToken`**；一切文件读写与云端请求均经 Rust 宿主代理核验。 |
| **Sidecar → Host**（流式推送） | `event.stream_chunk`（对话正文流）<br>`event.draft_stream_chunk`（长文/HTML 起草实时预览流）<br>`event.projection_changed`（`TaskRun` / `TaskPlan` / `TokenUsage` / `PendingDecision`）<br>`event.turn_lifecycle`（开始/挂起/终态） | Sidecar 实时把正文流、草稿预览流和折叠好的状态视图推送给前端。 |

### 2.3 安全与存储隔离铁律

1. **零明文令牌**：`SessionToken` 仅由 Rust `ENT` 托管在 macOS 系统钥匙串中；Sidecar 调模型时通过本地管道请 Rust `ENT` 代理实时过 `POST /gate/check` 并转发 SSE，Sidecar 进程内存和日志里永远不出现明文令牌。
2. **一进程一 SQLite 库**：Rust 宿主独占 `workspace.db`（文档元数据、Diff、时间轴、资源操作计划）；Sidecar 独占 **`agent_sessions.db`**（Event Log 与 Projection Cache），彻底消灭跨进程 `SQLITE_BUSY` 写锁冲突。

---

## §3 完整 12 大模块自然描述与技术规格

以下 12 个模块覆盖 Binder 专用 Agent 的**全部组成**，每一模块均包含通俗自然描述、工作机制、关键规格与外显效果。

---

### M1. 冻结微内核与装配层（`binder-boot` + Cordis Core）

- **自然描述（它是干什么的）**：
  整个 Agent 引擎的“主板和开机自检程序”。保留 DSH 极佳的内部插件解耦结构（插槽清晰、互不粘连），但在出厂编译时把机箱**彻底焊死**——只装 Binder 审核过的 12 个模块，禁止外部 `--patch` 或第三方插件挂载。
- **怎么工作**：
  启动时创建根 `Context`，按固化依赖图激活各服务（严格校验 `inject` 依赖与 `Schemastery` 配置）；任一核心安全或桥接模块未就绪即 Fail-Closed 拒绝启动。退出时用 `ctx.effect()` 按注册逆序（LIFO）自动释放全部监听与句柄。
- **关键规格**：复用 `vendor/cordis` + 精简 `app-boot`；硬锁唯一 `RuntimeProfile = "agent-edit-1.0"`。
- **外显效果**：用户零感知“插件”概念，行为高度稳定；研发内部改压缩/工具互不牵连。

---

### M2. 回合引擎、双队列与流式起草层（`binder-agent-loop`）

- **自然描述（它是干什么的）**：
  Agent 的“大脑节拍器”。负责接住用户的每一句话，组织多轮思考与工具循环，处理运行中插话、追问、停止，并在起草几千字长文或整页 HTML 演示时走专用流式快道，不让用户对着空白干等。
- **怎么工作**：
  - **独立作用域**：每个会话对应一个 `ReactLoopAgent` + `Scope`（`agent.ctx`），多标签会话彻底隔离。
  - **双队列 Inbox**：
    - `steer`（中途纠偏）：不打断正在跑的步骤，等当前步一结束立刻把新要求无缝塞进下一步；
    - `followup`（顺延追问）：当前回合跑完后自动开启下一回合；
    - 待 `DecisionRequest` 裁决期间，通过 `agent/pre-step` 暂停消费新消息，严守裁决门禁。
  - **共享前缀的无工具流式起草原语（Artifact Streaming）**：
    - *解决什么痛点*：如果把 3000 字长章或整页 HTML 塞进 `propose_edit` 的 JSON 参数里，极易触发网关空闲超时、JSON 转义截断，且用户干等三四十秒看不到一个字。
    - *机制*：当模型需要起草大段正文或整页 HTML 时，通过内核基于 DSH `fork`（**复用父会话 KV-Cache 前缀**，避免 GenOffice `streamText` 截断 8K 上下文丢细节的毛病）发起一次无工具纯文本流式子调用，内容实时经 `event.draft_stream_chunk` 渲染到前端草稿预览，结束后再原子封装为 `ChangeProposal` 交 `DE` 审阅（全程受同一 Gate、取消信号、TokenMeter 管控）。
  - **取消与自愈**：点「停止」立刻中止上游流，保留已生成的半截文字（`interrupted: true`），排空运行中工具并补齐未启动工具的中止记录。
- **外显效果**：中途补充要求极丝滑、长文/HTML 起草边写边看零白屏卡死、点停止不吞字不坏会话。

---

### M3. 事件溯源、实时投影与裁决反馈层（`binder-session` + `session-persistence-sqlite`）

- **自然描述（它是干什么的）**：
  Agent 的“黑匣子与实时仪表盘”。一切发生过的事只增不改地记进 `agent_sessions.db`；界面显示的进度条、任务计划、Token 消耗，全部由黑匣子实时折算，同时把用户对修改卡片的“口味偏好”自动喂回下一轮。
- **怎么工作**：
  - **Log 与 Surface 分离**：黑匣子永久保留完整原文供用户翻阅；发给模型的 `Surface` 窗口通过 `surfaceOp: replace` 支持无损压缩遮蔽，原记录一字不删。
  - **O(1) 实时投影（`SessionProjection`）**：每写一条事件只更新关心的投影单元（`TaskRun` / `TaskPlan` / `TokenUsage` / `PendingDecision` / `ExplicitEditTargetSet`）。简单问答不建 `TaskRun`；复杂任务才投影顶部 `TaskRunDock`（只读投影，不反向调度模型）。
  - **裁决即品味反馈（Adjudication Feedback）**：前端用户在 `DE` 上对一批 `DiffCard` 做出的「接受 / 拒绝 / 预览态手动微调」回执，会通过 `adjudication.feedback` 记入事件流并投影为轻量 `runtime-context` 增量事件喂给下一轮，让模型立刻知道用户嫌弃什么写法、喜欢什么改法。
  - **3 点同步刷盘与无损分叉**：调模型前、顶层调工具前、步前检查点强制刷盘；强杀重启自动闭合中断回合（`TOOL_OUTCOME_UNKNOWN` / `interrupted`）；支持从任意历史节点分叉新分支尝试不同改写方向。
- **外显效果**：前后端状态永不漂移；压缩后往上翻仍有原文；Agent 越聊越懂你的文字口味。

---

### M4. 上下文组装、文字心智保真与三层压缩层（`binder-context` + `token-meter` + `compaction`）

- **自然描述（它是干什么的）**：
  Agent 的“记忆管家、文脉守护者与省钱大脑”。既要让模型对整个工作区做到极致理解（懂文脉、懂风格、懂多模态文件），又要尽量命中模型缓存省钱，还要在聊几十轮时不“串味”、不撞预算墙。
- **怎么工作**：
  - **KV-Cache 稳定前缀**：节点 0 是静态 System Prompt + **固定不变的统一工具表**；易变现场（打开标签、`LogicalState` 版本哈希、选区、最新裁决反馈）放在独立 `runtime-context` 消息，**仅在变化时追加**。
  - **写作约束钉板（Pinned Editorial Brief）**：把用户明确设定的题材、文风基调、禁忌（如“去官话、克制”）、受众、合规红线、术语口径作为**受保护区域**，**永不参与滑窗遗忘，触发压缩时强制原样透传**，解决长会话“写着写着串味”的问题。
  - **文档脉络索引（Outline + 节意地图）**：弥补文档没有 `grep`/LSP 显性锚点的短板。工作台增量维护各文档的标题树 + 每节一句话摘要；模型收到“把前面语气太硬的几段改柔和”这类模糊语义指令时，先低成本读节意地图定位到 2~3 个目标节，再并发精准读正文。
  - **两级多模态协议**：
    - 一级（默认低成本）：PDF / PPTX / Excel / DOCX 先由宿主提取带页码/幻灯片号/Sheet 坐标的结构化文本与图表元信息；
    - 二级（按需视觉钻取）：仅在需要看复杂图表、版式、扫描件时调 `inspect_visual_page` 拉取 1~2 页渲染图；且卸载旧图片释放窗口时，**保留模型看图后的文字观察摘要**，不扔成空白占位符。
  - **数据与指令隔离（`PromptDataEnvelope`）**：所有正文、引用、外部文件、用户勾选的记忆（`MemorySelectionRef`）均标明来源（`LogicalState`/`DiskState`）、新鲜度与 `data-only` 标签，防 Prompt Injection。
  - **精确计量 + 三层文脉保真压缩**：`TokenMeter` 锚定真实 `TokenUsage` 与 `cacheReadTokens`；① Layer 1（>8,192 字符旧工具输出无模型裁头尾）→ ② Layer 2（旧图片卸载留文字摘要）→ ③ Layer 3（达 80% 窗口或真撞溢出时，复用前缀生成面向写作的 8 段摘要：脉络、风格禁忌、已采纳共识、待改项，保留尾部 16% 原文 + 钉板原样透传），另支持手动 `/compact`。
- **外显效果**：长文改 50 轮不撞预算墙也不串味；模糊语义改写定位精准；看 PPT/PDF/图表既省 Token 又不失忆；KV-Cache 命中率高、首字更快。

---

### M5. 工具调度管道、多模态返回与溢出治理层（`binder-tool-pipeline` + `spill-policy`）

- **自然描述（它是干什么的）**：
  工具执行的“交通指挥塔、蓄水池与质检回传通道”。决定哪些工具同时并发跑、哪些排队独占，防止超大输出撑爆上下文，并把宿主的排版诊断和视觉截图干净地回传给模型。
- **怎么工作**：
  - **Fail-Closed 并发池**：所有纯只读工具标记 `isConcurrencySafe: true` 自动并发执行（上限 8 路）；所有写提案、资源计划、决策工具自动形成独占屏障；`prepare`（授权）与 `complete`（落日志）严格保持模型顺序。
  - **12.5K Spill 蓄水池**：非 `read_doc` 工具返回超 **12,500 tokens** 时，完整内容落盘至会话私有临时区，只给模型头尾预览 + 取回路径，不报错、不丢数据。
  - **原生多模态结果 + 宿主诊断槽（`hostDiagnostics[]`）**：
    - 保留 DSH 原生 `tool/result` 支持 Image 块的能力（使应用内按需视觉自检在架构上天然成立，规避 GenOffice 纯字符串返回值的盲区）；
    - 工具返回信封预留标准 `hostDiagnostics[]` 字段，宿主在 `propose_edit` 预览后可直接附带确定性排版/结构警告（如“标题孤悬页尾”“表格超页宽”“HTML 标签未闭合”），模型无需截图即可零成本自修。
  - **参数防呆**：JSON Schema 强校验、体积 ≤ 1 MiB、嵌套 ≤ 32 层、统一 30s 超时保护。
- **外显效果**：多文件检索分析提速数倍；大搜索结果不报错；排版出现孤行/溢页/语法错时模型能直接看到诊断并自己修好。

---

### M6. 授权、白名单、定向拓权与前置裁决层（`binder-auth-policy`）

- **自然描述（它是干什么的）**：
  Binder 的“安全保镖”。因为固定了工具表且去掉了 OS 沙箱，一切防越权、防乱改、防双写、防越界访问外部目录的硬规矩，全都由它在工具动手前最后一毫秒（`tools/pre-execute`）严格执行。
- **怎么工作**：
  1. **显式编辑目标白名单（`ExplicitEditTargetSet`）**：仅当前文档、显式 `@mention`、用户确认的 `scope` 目标、新建文档可入白名单；模型搜过、读过的文件**绝不自动获编辑权**。
  2. **单次即焚授权票（`CapabilityGrant`）**：每次工具调用颁发绑定 `(turn_id, tool_call_id, seq, gate_passed)` 的一次性授权票，校验即核销；原生 `.docx` 强制无写权（自动引导走 `EditDraft`）。
  3. **结构化前置裁决（`DecisionRequest`）**：`plan_workspace_operation`、跨文件 `scope` 授权、`plan_choice` 等操作在 `prepare` 阶段异步挂起，前端弹出 `DecisionBar` 展示影响清单；确认后原子扩权/落盘并自动继续，取消也恢复回合体面收尾。
  4. **工作区外定向只读拓权（Scoped External Access）**：默认锁死在当前 `Workspace` 内；当任务需要浏览桌面等外部目录时，经 `DecisionRequest` + macOS 原生系统目录/文件选择器，临时授予**限定路径、默认只读、仅当会话/当轮有效**的外部目录白名单（禁全盘扫描、不自动授写权；*注：落地前需在 L1 `REQ-CORE-001/018` 中同步明示该受控边界*）。
  5. **乐观并发重锚 + 写副作用防重放锁**：提案携带 `block_id` 与 `(session_version, content_hash)`，支持用户高频共编时的非冲突局部重锚（改第 1 段不作废第 5 段提案）；写能力落盘 `CapabilityExecutionFact (Started → Settled)`，超时/状态不明时以 `AG_EFFECT_PENDING` 锁住后续写防双写。
- **外显效果**：绝不乱改未授权文件、绝不擅自删目录或扫硬盘；需要看桌面资料时点一下系统授权框即可安全读取；边聊边改自己文档也不易把 AI 提案顶失效。

---

### M7. 写作与排版守卫层（`binder-writing-guards`）

- **自然描述（它是干什么的）**：
  专治大模型“写作与排版通病”的质检员——防盲改、防报错死循环、防编造依据、防生成坏掉的复杂对象。
- **怎么工作**：
  - **守卫 1：`Outline-First`**：当前文档 > 16,000 字符时，未先调 `read_doc`/`list_blocks` 就盲目 `propose_edit` 直接打回（选区微调豁免）。
  - **守卫 2：同类只读失败 2 次熔断**：同一只读工具同参数第 2 次失败直接拦截后续工具调用，强制模型给出当前结果或向用户澄清，杜绝死循环烧钱。
  - **守卫 3：`EvidenceLedger` 核验**：`agent/turn-stopping` 阶段核验 `ProjectReport` 引用的 `evidence_id` 是否真在只读账本且有正文覆盖，无真实正文依据的自动降级为“不确定项”。
  - **守卫 4：两层审校与复杂对象预检**：
    - **零成本确定性硬检**（每次 `propose_edit` 前必跑）：格式/样式白名单、`DocumentObjectCapabilityManifest` 校验、`ProtectedObject`（如原生 DOCX SmartArt/OLE）禁止改内部、公式 LaTeX 语法检查、图表 Schema 校验、HTML 脚本/动画安全沙箱过滤（禁越权 API），不合法直接打回自纠，不把坏对象推给用户；
    - **按需语义审校模式**（仅用户显式要求“通篇合规/风格/一致性审校”时触发）：走独立只读步骤输出带 `block_id` 定位的问题清单，不给普通改写平白增加耗时。
- **外显效果**：长文档不盲改、报错不空转、分析报告有据可查、生成的公式/图表/HTML 动画不会出现白屏坏卡片。

---

### M8. 宿主三态桥接与统一对象工具集（`binder-host-bridge` + `binder-tools`）

- **自然描述（它是干什么的）**：
  Agent 伸进 Binder 桌面世界的“眼睛和双手”。面对文字、图片、表格、图表、公式、函数图、HTML 演示/动画等越来越丰富的文档元素，它**绝不搞“一种元素加两套工具”的膨胀设计**，而是用一套统一的“块骨架 + 按需展开对象 + 泛化能力清单”来优雅承接。
- **固定工具集（1.0 精简稳定，保 KV-Cache）**：
  - **只读感知类（全部 `isConcurrencySafe: true` 并发）**：
    1. `list_docs`：工作区（及已授权定向外部目录）结构概览。
    2. `workspace_glob`：文件名模式检索。
    3. `search_text`：跨文档全文关键词检索。
    4. `read_doc_map`：读取文档标题树与节意摘要地图（语义定位）。
    5. `read_doc`：游标分页读取文档统一 Block 骨架与正文（已打开优先读 `LogicalState`，未打开读 `DiskState`；复杂元素以 `[block_id | type | 摘要 | editable/protected]` 占位）。
    6. `inspect_object`：按 `block_id` 按需展开任意复杂对象内部数据（表格全量单元格、图表数据源、公式 LaTeX、HTML 脚本/动画源码、图片元数据）。
    7. `inspect_visual_page`：按需视觉钻取指定页码/幻灯片/HTML 预览渲染图（返回多模态 Image 块，用于复杂图表/版式/排版视觉自检）。
  - **受控写作与对象修改类（独占屏障，全部走 `DE` 审阅不直写盘）**：
    8. `propose_edit`：统一结构化修改入口，依宿主动态下发的 **`DocumentObjectCapabilityManifest`** 支持 `block_ops` / `style_ops` / 类型化对象补丁（表格、图片、图表、公式、函数图、HTML 嵌入动画块）；HTML 演示与排版建议在宿主/层 C 侧引入 **Brief 蓝图 + `--brief-*` Token 规范**，Word 原位修改由宿主侧执行**格式属性自动继承**（借鉴 GenOffice 经验证的层 C 最佳实践）。
    9. `draft_artifact`：调用 M2 共享前缀流式起草长章节或整页 HTML 演示（边流式预览边落 `ChangeProposal`）。
    10. `edit_blocked`：诚实报告无法安全提案的真实阻塞原因。
  - **资源与决策控制类（独占屏障）**：
    11. `import_image_asset`：复制工作区图片到受控项目媒体目录。
    12. `plan_workspace_operation`：生成不可变 `WorkspaceOperationPlan` / `CreateDocumentBundle` 交前置裁决，确认后由 `WS` 落盘并入 `WorkspaceTimeline`。
    13. `propose_decision`：发起 `scope` / `external_read_scope` / `plan_choice` / `permission` / `manual_confirm` 决策卡。
  - *（注：无本地 Shell；若未来确实需要“现场跑一段无副作用脚本算数据/生成图表数据”，可按需挂载 DSH 现成的纯内存受限 `ptc-runtime` VM，禁 FS 禁网络。）*
- **外显效果**：文档里叠加再多复杂元素，工具表依然干净稳定；Agent 既能精准改文字，也能安全改表格、图表、公式和 HTML 交互演示，且每笔变更可视化预览后由人类拍板。

---

### M9. 云薄端模型网关、分层路由与重试层（`llm-binder-gateway` + `llm-retry`）

- **自然描述（它是干什么的）**：
  Agent 与云端大模型之间的“安检口、成本管家与抗抖动稳定器”。保证商业计费和 BYOK 密钥零漏洞，同时把内部杂活分流给便宜模型降本，遇到临时限流自动稳住。
- **怎么工作**：
  - **实时门禁前置**：每轮调用前经 Rust `ENT` 代理实时 `POST /gate/check`（禁止缓存通过态）；401 清令牌重试 1 次仍失败报 `AG_GATE_DENIED`；断网明确拒绝不影响离线本地编辑。
  - **回合内锁模型 + 内部任务分层路由**：用户主对话/创作严格锁定所选主模型（不可用报 `AG_MODEL_UNAVAILABLE`，绝不静默降级）；但内部辅助杂活（如 M4 Layer 3 摘要压缩、工作区节意地图提取）支持在网关侧路由到低价快模型，显著压低商业化写作软件的 Token 成本。
  - **思维链与保活**：默认对用户隐藏原始内部推理文本，网关每 5 秒发 `progress` 心跳保活。
  - **有限退避重试**：遇 429 限流、5xx 或未出字断流时，按指数退避（500ms 起、±10% 抖动、上限 10s）自动重试最多 3 次，支持随时取消。
- **外显效果**：订阅门禁与 BYOK 密钥绝对安全；遇 429 波动无感跨过；整体云端推理成本更可控。

---

### M10. 轻量写作旁路（`binder-assist-lane`：`Autocomplete` & `InlineAssist`）

- **自然描述（它是干什么的）**：
  编辑器里的“快捷键闪电助手”。按 `⌘J` 续写或 `⌘K` 局部改写追求极速无感，因此**完全绕开主循环和会话日志**，直连 M9 网关。
- **怎么工作**：
  - `Autocomplete`（⌘J）：严格返回 **3 个 50–100 字候选**，不足 3 个静默丢弃；
  - `InlineAssist`（⌘K）：支持选区改写/光标插入与弹窗多轮微调（仅传上轮候选 + 新指令，不持久化）；
  - 复用 M9 的 `SubscriptionGate` 与 `AiGateway`；450ms 防抖、latest-wins、触发瞬间冻结字符锚点；断网/无订阅/失败**静默返回空候选，绝不弹窗打断写作心流**；采纳即普通编辑操作不入 `DE`。
- **外显效果**：快捷键响应飞快、不污染对话记录、断网不骚扰。

---

### M11. P1 受控扩展与 P2 `BuildMode`（含 50 万字超长篇演进槽位）

- **自然描述（它是干什么的）**：
  1.0 阶段不插电、不露空壳按钮的“标准化演进插座”，确保未来扩展不推倒重做内核。
- **预留能力**：
  - **P1 受控能力位**：显式触发的公开网页搜索与有限读取（禁内网/登录/下载，data-only 附来源）、TXT↔MD 目标副本转换、多既有文档冻结目标集编辑、一次性外部文件只读解析、用户显式勾选项目记忆（`MemorySelectionRef`）。
  - **P2 `BuildMode`（`CBT` 多文件项目构建 / 50 万字超长篇小说与大型标书）**：
    - 激活 DSH 原生 **`SubagentRuntime`**（`spawn` 干净上下文 + `fork` 复用前缀）与 **`TeamTaskBoard`**（持久化章节 DAG 任务板，支持跨重启断点续写）；
    - 接回**带检查点的受控版 `goal-round-driver`**（如每卷/每 5 章暂停等作者审阅，中间章节自动推进）；
    - 引入工作区持久化的 **「结构化故事/项目状态账本（Story Bible）」**（人物状态、时间线、伏笔/术语表），每写完一章由 Agent 提出账本更新提案，下一章子代理只读「总大纲 + 最新账本 + 前 2 章原文 + 本章细纲」，彻底解决长篇吃书与单会话爆炸。
- **外显效果**：1.0 界面克制干净；未来升级多文件项目与超长篇创作时，内核原地激活插槽即可承接。

---

### M12. 录制回放、可观测与测试治理层（`binder-replay` + `binder-telemetry`）

- **自然描述（它是干什么的）**：
  研发团队的“排障显微镜与离线回归神器”。把真实多轮写作对话录成无密钥脚本，CI 离线几秒钟 100% 复现压缩、授权、取消、崩溃与排版诊断场景。
- **怎么工作**：
  - 复用 DSH **`llm-replay`** 实现无密钥录制会话回放（支持 `throw`/`hang`/`paceMs` 故障注入）；
  - Debug 构建输出前后端统一 `traceId` 双轨脱敏日志（`trace.jsonl` + 显式开关 `model-io.jsonl`）与 `AgentFailureDiagnostic` 归因分类；生产日志零正文、零令牌、零密钥；
  - 接入 Binder 现有 `test:related` / `test:full` 与 `.governance/test-governance.json` 映射。
- **外显效果**：线上疑难问题可精准复现；发版回归快、稳、零真模型费用。

---

## §4 从 DSH 物理裁剪删除的模块清单

| 删除的 DSH 包组 | 约占体量 | 删除原因 |
|---|---:|---|
| `packages/client` + `apps/*` + `host/webserver` | ~610K 行 | Binder 自有 Tauri + React + TipTap 桌面端 |
| `packages/experimental/*` | ~311K 行 | 实验性 CUA / Browser / Forge / Webhook / STT 超出写作域 |
| `packages/api` + `packages/typert` + `packages/acp` | ~110K 行 | 桌面端仅需单点 NDJSON-RPC over stdio |
| `packages/{shell,subprocess,ssh,terminal,lsp,sandbox,jobs}` + `native/system` | ~90K 行 | `APC §1` 禁止命令执行与 OS 终端 |
| `packages/{mcp,skill,extensions,connector,boot/plugin-market}` | ~70K 行 | `APC §1` 禁止插件市场与运行时自修改 |
| `packages/{llm-deepseek*,llm-pi-ai,credentials,account}` | ~50K 行 | `APC §4.3` 禁止客户端内置 Provider SDK 或持有密钥 |
| `packages/{document,workflow,goal,schedule}`（注：`goal` 仅保留思路供 P2） | ~35K 行 | Binder 自有纯 Rust OOXML 引擎；1.0 禁止无人值守自驱 |

> **精简结果**：从 DSH 174 万行全仓中仅精选保留约 **6~8 万行生产级核心底座**，叠加约 **1.5~2.5 万行** Binder 4 条专属 Seam 与统一对象工具适配层。

---

## §5 分阶段落地路线图与工程风险兜底

### 5.1 分阶段里程碑

| 阶段 | 核心交付 | 验收门槛 |
|---|---|---|
| **Phase 0：裁剪与 Sidecar 骨架** | 抽离 DSH 精选子集为 `agent-sidecar/`，锁死 `agent-edit-1.0`，打通 Rust `SidecarManager` ↔ NDJSON-RPC 握手、心跳、崩溃自愈与优雅退出 | 空转内存 < 80MB，冷启动握手 < 800ms，优雅退出零僵尸进程，验证 DMG 签名公证方案 |
| **Phase 1：4 条 Seam 与统一工具闭环** | 落地 M6/M7/M8/M9（实时 Gate 代理、三态桥接、统一 Block 骨架 + `inspect_object`、授权白名单、`DecisionRequest`、确定性预检） | 跑通 `REQ-AG-001~004 / 006~009 / 011 / 013 / 015` 端到端主链 |
| **Phase 2：体验与心智增强** | 启用 M4 文脉钉板 + 节意地图 + 两级多模态 + 三层保真压缩、M2 `steer`/`followup` + 共享前缀流式起草、M3 裁决反馈、M5 只读并发 + Spill + `hostDiagnostics`、M9 退避重试与杂活分层路由、M10 轻量旁路 | 长文档 30+ 轮不断链不串味、长文/HTML 流式起草零白屏、多文件分析提速显著、429 模拟自动恢复 |
| **Phase 3：录制回放与打包压测** | 接入 M12 `llm-replay` 回归套件；完成 macOS DMG 体积、内存上限与长会话压测 | 核心多轮场景 100% 离线回放通过，内存峰值受控 |
| **Phase 4：灰度切换与退役旧 `ag/`** | 通过特性开关切换前端指向 Sidecar，完成 G5 系统验证后退役旧 Rust `src-tauri/src/ag/` 核心 | `test:full` + `governance:audit` + 真实人工验收全绿 |

### 5.2 路线 A 必须提前兜底的 4 个工程风险

1. **安装包体积与公证**：内置 Node/Bun 运行时使 DMG 增加 ~30–50MB，Phase 0 须优先实测单文件打包体积与 macOS Notarization 签名链路。
2. **双进程内存控制**：给 Sidecar 设 V8 `--max-old-space-size` 上限（如 512MB），`spill-local` 临时文件按会话自动清理。
3. **跨进程 `LogicalState` 版本一致性**：每次 `propose_edit` 携带 `block_id` + `(session_version, content_hash)`，由 Rust `DE` 做原子校验与非冲突局部重锚。
4. **SQLite 并发锁**：严格执行“一进程一库”（Rust 写 `workspace.db`，Sidecar 写 `agent_sessions.db`），跨库状态仅通过不可变 ID 与 `CapabilityExecutionFact` 对齐。
