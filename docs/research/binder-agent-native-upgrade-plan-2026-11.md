# Binder 原生 Agent 能力改造计划（副本双轨验证模式）

- **文档定位**：Binder 原生 Rust/TS Agent 演进与改造落地计划（L4 方案计划，不改造/不引入 DSH Sidecar，直接基于 Binder 现有代码体系演进，通过独立副本启动验证与 A/B 对照）
- **计划日期**：2026-11-22
- **核心策略**：**不引入 Node Sidecar，保持 Binder 单一 Rust/Tauri 进程优势**；在独立 Git Worktree 副本中按 5 个波次（Wave 0 → Wave 4）逐项吸收 DSH 与 GenOffice 经过验证的内核机制，每完成一波即可与现网稳定版双开对照验收。

---

## §1 「副本模式」双轨验证机制设计

为了做到**零风险改造、随时可回滚、新旧版本同屏 A/B 对比**，采用 **Git Worktree 独立副本 + 隔离运行环境**，不触碰主工作目录的稳定代码与数据：

| 隔离项 | 稳定基线版（当前主仓） | 改造验证副本（Agent-V2） | 隔离目的 |
|---|---|---|---|
| **代码目录与分支** | `/Users/imatstarbucks/binder`（主分支） | `../binder-agent-v2`（`git worktree add -b feat/agent-v2-upgrade`） | 共享 Git 对象省空间，代码改动与编译缓存彻底物理隔离 |
| **本地数据库** | 默认 `<app_data_dir>/workspace.db` | 独立 `BINDER_APP_DATA_DIR`（如 `~/.binder-agent-v2`） | 防止新表/迁移污染现网聊天历史与 Diff 状态 |
| **本地网关端口** | `http://localhost:8787` | `http://localhost:8788`（或共用网关、隔离日志文件） | 支持两个客户端窗口同时启动并对照抓包/日志 |
| **视觉区分** | 正常窗口标题 `Binder` | 副本编译期/环境变量标示 `Binder [Agent-V2]` | 避免双开对比时点错窗口 |
| **治理合回规则** | 保持现网 `governance:audit` 全绿 | 副本内自由迭代验证；每波验收达标合回主分支前，再按 Binder 门禁补齐 L1/L2 设计规则、`@GOV` 与 `test:related` | 兼顾原型验证速度与主分支治理严谨性 |

---

## §2 分波次改造总览（Wave 0 → Wave 4）

按 **“先建评测基线 → 先拿最高性价比红利 → 再攻长文续航与体验 → 最后做统一对象与解耦”** 的顺序推进，每一波都可独立启动副本验收：

| 波次 | 主题 | 解决的核心痛点 | 预计改动面 |
|---|---|---|---|
| **Wave 0** | 副本隔离与离线回放基线 | 解决“改完不知道有没有变好/有没有回归”的问题 | Worktree + `ag/dev_log.rs` + 回放测试夹具 |
| **Wave 1 (P0)** | **KV-Cache 稳定 + 只读并发 + 429 重试** | 降本提速、抗限流抖动（投入最小、体感提升最快） | `tool_registry.rs`、`turn_prompt.rs`、`turn_tool_loop.rs`、`ent/gateway.rs` |
| **Wave 2 (P0)** | **三层保真压缩 + 12.5K Spill + 裁决反馈** | 彻底解决长文档撞 `AG_PROMPT_BUDGET_EXCEEDED`、多轮串味与大搜索拒返 | `context.rs`、`prompt_runtime.rs`、`tool_exec.rs`、`history.rs`、`db/mod.rs`、`agService.ts` |
| **Wave 3 (P1)** | **`steer`/`followup` 队列 + 流式长文起草 + 排版诊断与多模态** | 解决按 Enter 强杀、3000 字长文/HTML 干等截断、排版无反馈 | `turn_control.rs`、`turn_tool_loop.rs`、`Composer.tsx`、`agStore.ts`、`de/` |
| **Wave 4 (P1/P2)** | **统一对象协议 + 节意地图 + 定向拓权 + 内核解耦** | 承接图表/公式/动画复杂元素、模糊语义定位、桌面外设只读与未来 50 万字 `CBT` | `tool_registry.rs`、`tool_exec.rs`、`workspace/`、`ag/` 目录分包 |

---

## §3 逐波次详细改造清单（落实到具体文件与验证指标）

### Wave 0：搭建验证副本与「无密钥录制回放」基线

- **做什么**：
  1. 用 `git worktree` 创建 `../binder-agent-v2` 副本，配置独立 `BINDER_APP_DATA_DIR`、`BINDER_GW_URL` 与窗口标题标识。
  2. 借鉴 DSH `llm-replay`，利用 Binder 已有的 `ag/dev_log.rs`（`BINDER_MODEL_IO_AUDIT` 产出的 `model-io.jsonl`），在 `cloud/dev-gateway/` 或 Rust 测试层增加一个 **Replay Mock Gateway**：能直接回放录制好的真实 SSE 流，并支持注入 `429`、`502`、断流与延迟。
  3. 选取 **10 条固定基准写作任务**（单段微改、3 万字长文档跨节修改、6 篇参考资料综合分析、新建文档、跨文件 `scope` 授权、中途取消、超大搜索结果等），先在稳定版跑出基准耗时、Token 消耗与成功率。
- **验收标准**：能同时打开稳定版与 `[Agent-V2]` 副本；10 条基准用例可离线无密钥一键回放。

---

### Wave 1（P0）：稳前缀、并发读、抗抖动（最快见效）

#### 1A. 固定工具表 + KV-Cache 稳定前缀
- **现状问题**：`tool_registry.rs:167-195` 在 `MicroEdit`/`LocalPolish` 时会中途删减 `tools` 数组，且 `AgentContextFacts` 每次变化都在前部改写，导致 Provider KV-Cache 频繁失效。
- **改造内容**：
  - `src-tauri/src/ag/tool_registry.rs`：停止在 `PromptManifest` 中随 `EditGranularityV1` 删减工具定义，保持发送给模型的 `tools` 数组稳定（仅保留 `tools_frozen = true` 的终极熔断）；所有细粒度范围与权限拦截全部留在 `validate_requested_tool_for_grant`。
  - `src-tauri/src/ag/turn_prompt.rs` & `context.rs`：将静态 System Prompt 固定在最前，将易变的运行态事实（打开标签、选区、`LogicalState` 哈希）抽离为独立 `runtime-context` 消息，仅在内容哈希变化时追加。
  - `cloud/dev-gateway/providers.mjs` & `src-tauri/src/ent/gateway.rs`：透传并记录真实 `cache_read_tokens` / `cache_creation_tokens` 到 `dev_log` 与会话统计。

#### 1B. 只读工具 Fail-Closed 并发执行池
- **现状问题**：`turn_tool_loop.rs:3577` 对多工具批次严格串行执行，分析 6 篇文档耗时翻倍。
- **改造内容**：
  - `src-tauri/src/ag/tool_registry.rs`：给工具元数据增加 `concurrency_safe: bool`（仅 `read_doc`、`list_docs`、`list_blocks`、`search_text`、`workspace_glob`、`list_tables`、`list_images` 为 `true`，其余默认 `false` 独占屏障）。
  - `src-tauri/src/ag/turn_tool_loop.rs` & `tool_exec.rs`：对连续的 `concurrency_safe` 只读工具，先按模型顺序完成授权校验（`CapabilityGrantV2`），再派发到受控并发池（上限 **6~8 路**）并行执行，最后严格按模型原始顺序落盘 `ToolResult` 与 `EvidenceLedger`。

#### 1C. 429 / 5xx 有限指数退避重试
- **现状问题**：`turn_tool_loop.rs:2481` 对 `HTTP 429` 和 `5xx` 不重试，模型限流直接弹出失败气泡。
- **改造内容**：
  - `src-tauri/src/ent/gateway.rs` & `turn_tool_loop.rs`：在 `visible_output_chars == 0` 且未触发副作用前提下，对 `429` / `5xx` / 网络断流增加最多 **3 次** 指数退避重试（`500ms → 1s → 2s`，±10% 抖动，上限 `10s`，尊重 `Retry-After`）；等待期间监听取消信号可随时中止；向前端推送轻量重试状态提示。

- **Wave 1 验收对比**：多文档分析耗时降低 40%+；多轮对话 `cache_read_tokens` 命中率显著上升；模拟 `429` 限流可无感自动恢复。

---

### Wave 2（P0）：长文续航与文字心智保真（核心体验质变）

#### 2A. 三层文脉保真压缩 + 「写作约束钉板」
- **现状问题**：`context.rs` 无摘要压缩，单轮或长会话易撞 `AG_PROMPT_BUDGET_EXCEEDED`；且滑窗丢弃早期轮次后容易丢掉用户起初定下的文风与禁忌。
- **改造内容**：
  - `src-tauri/src/db/mod.rs` & `ag/history.rs`：给会话事件增加轻量**遮蔽区间记录**（类似 DSH `surfaceOp: replace`），压缩摘要仅遮蔽发给模型的历史窗口，**用户聊天界面原文一字不删**。
  - `src-tauri/src/ag/context.rs` & `prompt_runtime.rs`：
    1. **写作约束钉板（Pinned Editorial Brief）**：从会话中提取并保护用户明确的题材、文风、禁忌、受众与术语口径，永不滑窗丢弃、压缩时强制原样透传；
    2. **Layer 1（无模型快速裁剪）**：窗口吃紧时，先将历史中超过 `8,192` 字符的旧 `ToolResult` 保留头 `4,096` + 尾 `1,024` 字符；
    3. **Layer 2（LLM 摘要压缩）**：当估算 Token 达输入上限 **80%**（或真撞溢出）时，调用网关生成面向写作的 8 段结构化摘要（脉络、风格禁忌、已采纳共识、待改项）替换前序历史、保留尾部 16% 原文；支持在 `ent/gateway.rs` 将压缩杂活路由给低价快模型；
    4. 前端 `Composer` 增加手动 `/compact` 触发入口。

#### 2B. 工具输出 12.5K Spill 蓄水池
- **现状问题**：`tool_exec.rs:993` 对超 12,000 字符的结构化读结果直接报 `AG_TOOL_RESULT_TOO_LARGE` 拒掉。
- **改造内容**：
  - `src-tauri/src/ag/tool_exec.rs`：超限时将完整结果写入会话临时 Spill 文件（随会话清理），向模型返回头尾预览 + `[...]` + 片段取回游标/引用，不再直接报错打断思路。

#### 2C. 裁决即品味反馈（Adjudication Feedback）
- **现状问题**：用户拒绝了某几张 `DiffCard` 或在预览态手动改了措辞，下一轮模型并不知情，还会重复同样的文风毛病。
- **改造内容**：
  - `src-tauri/src/de/routes.rs` & `src/services/agService.ts` & `src-tauri/src/ag/turn_prompt.rs`：记录上一批 `DiffCard` 的「接受 / 拒绝 / 人工微调差异摘要」，作为轻量增量事实随下一轮 `runtime-context` 注入模型。

- **Wave 2 验收对比**：在 3 万字长文档上连续交互 30 轮零 `AG_PROMPT_BUDGET_EXCEEDED`；第 25 轮仍牢记第 1 轮定的文风禁忌；拒掉某类改法后下一轮明显收敛。

---

### Wave 3（P1）：交互丝滑度、长文流式起草与排版自检闭环

#### 3A. 运行中 `steer` / `followup` 双队列
- **现状问题**：`Composer.tsx:468` 在运行中按 Enter 会直接强杀当前回合重来。
- **改造内容**：
  - `src-tauri/src/ag/turn_control.rs` & `turn_tool_loop.rs`：为活跃会话增加内存+持久化双队列（`next_step` / `next_turn`）；在每步结束点消费 `steer`，在回合结束点消费 `followup`；`AwaitingDecision` 期间保持门禁锁定不消费队列。
  - `src/components/ag/Composer.tsx` & `agService.ts`：运行中保留「停止」按钮，同时允许用户输入补充消息选择「下一步切入（steer）」或「排队执行（followup）」。

#### 3B. 共享前缀无工具流式起草（`draft_artifact`）
- **现状问题**：生成 2500~3000 字长章或整页 HTML 演示时，塞进 `propose_edit` JSON 参数易超时/截断，且用户干等看不到字。
- **改造内容**：
  - `src-tauri/src/ag/turn_tool_loop.rs` & `tool_exec.rs`：新增 `draft_artifact` 工具，内部复用当前会话前缀发起一次无工具纯文本流式网关调用，通过新事件 `AgTurnEvent::DraftChunk` 实时流式推送前端预览区，完成后自动封装为 `ChangeProposal` 交 `DE` 生成 `DiffCard`（受同一 Gate 与取消信号管控）。

#### 3C. 宿主排版诊断槽（`hostDiagnostics[]`）与两级多模态视觉自检
- **现状问题**：模型看不见自己排出的版面有没有孤行寡行、表格撑破页宽或 HTML 标签未闭合，也无法按需看复杂图表/扫描件页面。
- **改造内容**：
  - `src-tauri/src/ag/tool_exec.rs` & `src/services/agService.ts`：在 `propose_edit` 返回信封中增加 `hostDiagnostics[]`，由前端 `documentLayout` 分页引擎与 HTML 校验器在预览后零成本回传硬排版警告（孤行/溢页/语法错）供模型自修。
  - `src-tauri/src/ag/tool_exec.rs` & `ent/gateway.rs`：扩展 `ToolResult` 支持多模态 Image 块 + 两级多模态（默认先结构化文本，按需调 `inspect_visual_page` 看 1~2 页渲染图；卸载旧图时保留文字观察摘要）。

- **Wave 3 验收对比**：长章/整页 HTML 起草 2 秒内开始出字且零 JSON 截断；中途补充要求不用重头读文档；排版硬伤（如未闭合 HTML / 标题孤悬）模型能自动发现并修复。

---

### Wave 4（P1/P2 底座铺路）：统一对象协议、语义地图、定向拓权与内部解耦

#### 4A. 统一 Block 骨架 + `inspect_object` + 泛化对象能力清单
- **改造内容**：
  - 将 `BDocxCapabilityManifest`（`bdocx_capabilities.rs`）泛化为 `DocumentObjectCapabilityManifest`，把表格、图片、图表（`ColumnChart`）、公式（`MathNode`）、函数图、HTML 动画块（`EmbeddedComponent`）统一收口到 Block 骨架占位 + `inspect_object(block_id)` 按需展开 + `propose_edit` 类型化补丁；
  - 在 `propose_edit` 落地前增加确定性预检（Schema / LaTeX / JS 语法 / HTML 沙箱安全）与 `ProtectedObject` 只读保护。
  - HTML 排版与演示在层 C 引入 **Brief 蓝图 + `--brief-*` Token 提示规范**；Word 原位替换强化属性继承不破坏原有版式。

#### 4B. 文档节意地图（`read_doc_map`）与定向外部只读拓权
- **改造内容**：
  - 新增 `read_doc_map`（工作台增量维护文档标题树 + 每节一句话摘要，支撑“改柔和语气”等无关键词模糊定位）；
  - 在 `workspace/` + `ag/task.rs` 增加经 `DecisionRequest` + macOS 原生目录选择器触发的**限定路径、默认只读、仅当会话有效**外部目录定向访问能力（合回主仓前同步更新 L1 `REQ-CORE-001/018`）。

#### 4C. `src-tauri/src/ag/` 内部「层 B / 层 C」整理（为 P2 50 万字 `CBT` 铺路）
- **改造内容**：将 `src-tauri/src/ag/` 内部按 `kernel/`（回合、循环、队列、压缩、重试、投影）与 `domain/`（三态读、对象工具、写作守卫、`DE`/`WS` 桥接）清晰分包，为未来 P2 `BuildMode`（`CBT` 多文件分章并发 + 结构化故事状态账本 + 受控检查点续写）扫清耦合障碍。

---

## §4 全程不可突破的 6 条 Binder 安全红线

在副本改造的每一个 Wave 中，以下底线**严禁弱化或绕过**：
1. **门禁前置**：每一次模型调用（含重试、压缩摘要、`draft_artifact`）必经实时 `SubscriptionGate` 与 `AiGateway`，客户端零密钥、零 Provider SDK。
2. **绝不直写盘**：一切文档内容修改必经 `DE` 生成 `PendingDiff`/`DiffCard` 由人类裁决；一切目录资源操作必经 `WorkspaceOperationPlan` + `DecisionRequest` 前置裁决。
3. **显式目标集**：`ExplicitEditTargetSet` 单调白名单不可被只读检索结果或模型文本绕过。
4. **单次即焚授权与写锁**：`CapabilityGrantV2` 单次消耗与 `CapabilityExecutionFactV1`（`AG_EFFECT_PENDING`）防双写机制完整保留。
5. **零 Shell 执行**：绝不引入本地命令执行或开放无约束全盘扫描。
6. **诚实验证**：每一波验证均须基于副本真实运行与回归测试，区分自动化通过与人工体感验证。
