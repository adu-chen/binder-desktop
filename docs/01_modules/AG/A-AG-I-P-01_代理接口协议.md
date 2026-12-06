---
文档编号：AG-I-P-01
文档状态：A
负责模块：AG
文档职责：AG 代理模块级接口协议（L2 接口层）——声明代理回合、工具、辅助、流式事件与 agent-edit-1.0 Runtime Profile 的冻结接口
上游约束：A-SYS-I-P-02_IPC协议.md（骨架、流式逻辑契约）、A-SYS-I-P-03_云接口契约.md（CLOUD-GATE/INVOKE、SM-SYS-01、X-SEQ-001）、A-AG-M-T-01_代理技术设计.md（BR-AG-* 规则、AG-TURN/TOOL/ASSIST、X-FORBID-006）、A-AG-M-S-01_代理状态机设计.md（SM-AG-01/02/03/04）、A-DE-I-P-01_DiffEdit接口协议.md（generate_diff 承接产出）、A-ED-I-P-01_编辑器接口协议.md（apply_edit/装饰层）、A-REF-M-T-01（注入载荷）、ADU.md
直接承接：AG command 与 AgTurnEvent wire 契约；门禁/网关经 A-SYS-I-P-03；产出交 DE（de.generate_diff）；辅助采纳经 ED（ed.apply_edit）；显式引用由 REF 供给，用户明确选择的项目记忆按引用消费
使用边界：本文声明 AG 接口语义级签名；门禁/网关协议字段归 A-SYS-I-P-03（不重定义）；落盘经 DE→WS（不重复）；呈现经 ED（不重复）；不新增 RULE/CHAIN/CONSTRAINT/TERM；工具清单/提示词/模型档延实现期运营配置
变更要求：门禁前置语义变更涉 APC §13 须先授权；产出接口变更复核 DE；辅助采纳接口变更复核 ED；工具回注接口变更复核 SM-AG-02
治理成熟度：draft
---

# Binder 代理接口协议（AG · L2 接口层）

## §1 文档定位

```
A-SYS-I-P-02（骨架）+ A-SYS-I-P-03（门禁/网关契约）→ 本文（AG 回合/工具/辅助接口）→ 实现 + @GOV(追溯 A-AG-M-T-01)
门禁前置：每个发起 command 内部必经 ENT 门禁通道（SM-SYS-01 GatePassed）方达网关——X-SEQ-001 在接口层的硬约束
产出：SM-AG-02 `propose_edit` → de.generate_diff；辅助采纳 → ed.apply_edit
```

**接口层门禁不变量（X-SEQ-001 / BR-AG-VERIFY-001）**：下列任一发起 command 的实现路径中，
模型调用前必经门禁；无有效订阅/断网时——代理/工具回合 command 返回 GateDenied 类错误，
辅助类 command 静默返回空候选（不报错、不打断编辑）。接口签名不暴露任何绕过门禁的入口。

## §2 代理回合接口（AG-TURN / SM-AG-01）

| command/事件 | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `ag.start_turn` | session_id、`runtime_profile=agent-edit-1.0`、DocRef、prompt、已打开文档 `open_doc_snapshots`、注入引用集（`references` 主通道；旧 `mentions/block_refs` 兼容，可空）、`Channel<AgTurnEvent>` 句柄 | turn_id（SM-AG-01 启动）；流式经 channel 回推（§2.1）；后端先落 `draft`，终态更新 status | **gate_denied**（无订阅/断网，不可绕过）；`AG_RUNTIME_PROFILE_UNSUPPORTED`；事实/组装失败；模型请求澄清则进入原回合等待 | 经门禁→网关；BR-AG-STATE-001/VERIFY-001/PERSIST-001/DATA-002/004/005 |
| `ag.cancel_turn` | turn_id | 触发后端 CancellationToken；中断流和后续工具调度；返回 Cancelled 或 already_terminal | 未知 turn_id→not_found | SM-AG-01 cancel；幂等 |
| `ag.turn_stream`（`Channel<AgTurnEvent>`） | turn_id、channel（随 start_turn 传入） | append-only TurnEvent 的安全 wire 投影（§2.1） | 流式错误→Error 分支（统一错误形状） | BR-SYS-STATE-002 / BR-SYS-STATE-008 |
| `ag.list_sessions` | — | 当前 workspace 的代理编辑会话元数据列表；含 activeSessionId | 无 active workspace → 空列表 | BR-AG-PERSIST-001（标签元数据全恢复） |
| `ag.save_session` | session_id、title、mode、archived、open_index、is_active | ok | 无 active workspace → 错误 | BR-AG-PERSIST-001（标签元数据持久化） |
| `ag.save_turn` | session_id、turn_id、rel_path、AgentTurnPayloadV2（兼容 UI 物化视图） | ok；仅 upsert 可重建展示投影，不写运行状态或 TurnEvent | payload 引用未知 event/diff → 拒绝 | BR-AG-PERSIST-001（兼容投影缓存） |
| `ag.list_turns` | session_id | 指定代理编辑会话的回合历史列表（按 created_at 升序） | session 不属当前 workspace → 拒绝 | BR-AG-PERSIST-001（内容懒加载） |
| `ag.list_turn_events` | turn_id、after_seq? | 该回合按 seq 升序的安全事件投影 | turn 不属当前 workspace → 拒绝 | TERM-AG-022；恢复/补流 |
| `ag.delete_session` | session_id | 删除当前 workspace 指定代理编辑会话及其回合 payload 记录；返回删除计数 | 无 active workspace → 错误；代理回合进行中前端禁用 | BR-AG-PERSIST-001（用户删除历史会话） |

> 含修改建议的回合产出：回合内部经 `de.generate_diff` 交 DE（AG 无直接写盘，X-FORBID-006）；
> 流式仅回显，落盘必经 diff 裁决链。

### §2.1 流式回传契约（AgTurnEvent · 前后端双轨同步冻结点）

> 本节是 AgTurnEvent 前后端 wire contract 的**唯一真源**，由 A-AG-X-L-04 的实现与验证工作承接。
> **物理传输** Tauri 2 `Channel<AgTurnEvent>`（SY-02 选型，per-call channel，不经
> dispatch 信封）；**事件语义**承 BR-SYS-STATE-002 三终态。本节为语义级接口签名，不新增注册类治理块。
>
> **与 SYS `ipc::StreamEvent` 的关系（分层不同·非重复）**：`ipc::StreamEvent` 是通用 IPC 传输契约
> （dispatch 信封 + correlation_id，BR-SYS-STATE-002）；`AgTurnEvent` 是 AG 回合**领域**事件，走
> 独立 per-call `Channel<T>`（channel 即回合关联，故用 turn_id 而非 correlation_id）。终态语义相通，
> 但传输层不同故用独立 wire 类型，**不复用** `StreamEvent`（避免把领域事件埋进通用 `data`），
> 也不与之重名。

**AgTurnEvent envelope 与 payload**（`src-tauri/src/ipc/mod.rs`；字段 camelCase，payload `tag="type"` snake_case）：

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub struct AgTurnEvent {
    event_id: String,
    turn_id: String,
    seq: u64,
    occurred_at: i64,
    payload_version: u32,
    event: AgTurnEventPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgTurnEventPayload {
    Chunk        { text: String },
    IntentUpdated { revision: u64, projection: IntentResultV2 },
    RouteUpdated { revision: u64, summary: String, steps: Vec<TaskStepProjectionV2> },
    ToolRequest  { tool_call_id: String, tool_name: String, params: serde_json::Value },
    ToolResult   { tool_call_id: String, tool_name: String, result: String, success: bool,
                   evidence_ids: Vec<String> },
    DiffProposed { diff_id: String, proposal_batch_id: String, group_index: u32,
                   group_count: u32, rel_path: String, task_run_id: Option<String> },
    StepProgress { action: String, label: String, detail: Option<String> },
    DecisionRequestProposed { request_id: String, kind: String, payload: serde_json::Value },
    DecisionRequestResolved { request_id: String, outcome: String },
    ClarificationRequired { text: String },
    Done         { stop_reason: String, usage: Option<TurnUsage> },
    Error        { code: String, message: String, retriable: bool },
}
```

> **回合用量（2026-12-04，DISPLAY-TOKEN-USAGE-01）**：`Done.usage` 为本回合全部模型调用的
> `inputTokens`/`outputTokens` 合计，只用于前端展示与审计视图，不参与授权、预算门禁或完成判定；
> 厂商未回报 usage 或旧事件缺省时该字段省略。前端页脚按「↑输入 ↓输出」紧凑显示。
>
后端持久化 TurnEvent 可包含不向 UI 公开的 Gate/Context/Provider 元数据事件；AgTurnEvent 只能是同一 seq
空间的安全投影，不得另造顺序或覆盖已发送事件。`IntentUpdated/RouteUpdated` 只呈现可见语义与候选工作，
不得携带隐藏推理、CapabilityGrant 或“执行下一步”命令。

> **澄清等待事件（2026-08-14，AG-1.0-IMP-CLARIFICATION-01 / BR-SYS-STATE-007）**：
> `ClarificationRequired` 是**非终态**事件——回合不终结、不锁存终态、不发 Done；前端投影为
> `clarifying` 等待态（AgentTurnStatus）；用户补充输入时使用同一 `turn_id` 受控重入原 AgentTurn 的
> Assembling，不取消、不创建新 AgentTurn；用户也可在此阶段显式取消。
> 澄清事件由模型可见输出产生；进入等待后不调用门禁/网关/工具。用户补充后重新组装和过 Gate。

> **事件顺序即时序契约（2026-08-07，承接 BR-AG-UI-001 / TERM-AG-011）**：同一回合内
> `Chunk / IntentUpdated / RouteUpdated / StepProgress / ToolRequest / ToolResult / DiffProposed / DecisionRequest* / ClarificationRequired / 终态`
> 按实际发射顺序经 Channel
> FIFO 到达前端；前端据此重建"正文↔工具卡↔Diff 卡"的交错时序（消息片段），接口分支本身不变。

**ag_start_turn 现有 v1 命令签名**（独立 `tauri::command`，不走 dispatch 信封；P00 的 v2 设计见 §2.3，尚未接入）：

```rust
#[tauri::command]
async fn ag_start_turn(
    turn_id: String,
    session_id: String,
    runtime_profile: String, // 1.0 仅允许 "agent-edit-1.0"
    prompt: String,
    provider: Option<String>,
    model: Option<String>,
    active_doc_path: Option<String>,
    active_doc_content: Option<String>,
    active_doc_format: Option<String>,
    open_doc_snapshots: Vec<OpenDocSnapshot>,
    agent_context_facts: Option<AgentContextFactsV1>, // 缺失/未知/身份漂移在 Gate 前失败关闭
    history: Vec<HistTurn>,
    mentions: Vec<String>,
    block_refs: Vec<BlockRef>,
    references: Vec<ReferencePayload>,
    on_event: Channel<AgTurnEvent>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), IpcError>
```

1.0 中 `runtime_profile` 不得由前端仅用 edit/build 展示态隐式推断；后端必须显式校验。`BuildMode` 在
独立 Runtime Profile 与 CBT 系统验证完成前返回 `AG_RUNTIME_PROFILE_UNSUPPORTED`，不得仅切换模型后
复用 agent-edit Prompt/Context/Tools。

`OpenDocSnapshot` 语义与字段以 A-SYS-I-P-01 §3 为唯一来源，serde 使用 camelCase：

```rust
struct OpenDocSnapshot {
    rel_path: String,
    content: String,
    edit_format: String,
    source: String, // active_editor / active_editor_session / open_editor_session
    dirty: bool,
    session_version: u64,
    content_hash: String,
    captured_at: i64,
}
```

`agent_context_facts` 使用 A-SYS-I-P-01 BR-SYS-DATA-008 的 `agent-context-facts-v1` 共享结构：只携
workspace/turn 身份、活动与打开会话元数据、显式 SelectionFact 和当前 AgentSession 的 ProposalFact，
不复制文档正文。ProposalFact 固定携 `diffId/sessionId/relPath/state/effectStatus/saved`，不携带 diff 内容。
后端必须逐项与同轮 `open_doc_snapshots`、active workspace、active_doc_path、AgentSession、
`references.selection` 及兼容 `block_refs` 交叉核验；任何 source/sessionVersion/contentHash/路径/身份不一致均在
Gate/provider/ToolCall 前拒绝。
该参数是事实载荷，不是 CapabilityGrant 或 ExplicitEditTargetSet 的授权来源。

`HistTurn` 为历史对话投影，serde 使用 camelCase：

```rust
struct HistTurn {
    role: String,
    content: String,
    rel_path: Option<String>, // 本历史消息所属文档；缺失时不得当作当前文档事实
    turn_id: Option<String>,
}
```

边界：`history` 不再允许作为裸 `role/content` 事实层输入。AG 后端按 `active_doc_path` 和预算形成带来源的
有限历史候选：同 `rel_path` 可作为同文档 P1 背景，其他历史只能以明确标注来源的弱摘要进入，均不得
覆盖当前 OpenDocSnapshot。是否沿用由模型写入 IntentResult revision；后端不得通过关键词先行固定语义，
历史身份也不得扩大 ExplicitEditTargetSet 或 CapabilityGrant。

历史 wire DTO 不变。运行时只对本次模型输入生成有标记的历史摘录，不覆盖持久化消息；同 AgentTurn
用户与助手消息优先作为一个对话单元处理。全文、摘录与未纳入历史必须可区分，摘录保留身份但不授予
任何目标或工具权限。`history_assembled` 为内部脱敏事件，记录候选、纳入、丢弃、摘录数量、字符数及
由完整请求剩余容量派生的历史额度；不作为用户回答、业务完成或长期记忆落库证据。

### §2.2 历史恢复接口（BR-AG-PERSIST-001）

历史恢复走 dispatch 信封，属于 workspace 控制态查询/更新：

```typescript
type AgentTurnStatus = "completed" | "error" | "cancelled" | "gate_rejected" | "draft" | "clarifying" | "awaiting_decision";

interface AgentSessionDto {
  session_id: string;
  title: string;
  mode: "edit" | "build";
  archived: boolean;
  open_index: number;
  is_active: boolean;
  created_at: number;
  updated_at: number;
  last_active_at?: number | null;
}

interface AgentTurnDto {
  turn_id: string;
  session_id: string;
  status: AgentTurnStatus;
  rel_path?: string | null;
  payload: AgentTurnPayloadV2;
  created_at: number;
  updated_at: number;
}

interface AgentSessionDeleteResult {
  deleted_sessions: number;
  deleted_turns: number;
  deleted_payloads: number;
  deleted_events: number;
}
```

`mode="build"` 仅是历史/additive 会话元数据兼容值，不对应 Agent 1.0 可启动 RuntimeProfile、入口或模型调用；
`ag.start_turn` 在 1.0 仍只接受 `agent-edit-1.0`。

`ag.list_sessions` 必须返回全部代理编辑会话元数据；前端打开/切换 workspace 后仅 eager-load
`is_active=true` 的会话 turns，其余会话点击时调用 `ag.list_turns(session_id)` 懒加载。
`ag.save_session` 用于新建、切换、关闭/归档、标题或模式变更后的元数据持久化。
后端 TurnEvent 与领域事实是运行真源：`ag_start_turn` 先创建 `draft` 并开始追加事件，状态只由状态机与
terminal_latch 派生。`ag.save_turn` 仅保留为前端展示物化缓存的兼容入口，不能覆盖 status、事件顺序、
工具结果、DecisionRequest 或 Diff 事实；缺失/损坏时必须能用 `ag.list_turn_events` 与 DE/WS 事实重建。
`ag.delete_session` 只删除当前 workspace 内指定代理编辑会话的 AG 历史记录（含 TurnEvent），不删除 DE `pending_diffs` /
`diff_payloads`；前端必须在无活动代理回合时调用，成功后从历史/标签列表移除该会话。若删除的是活动
会话则切换到剩余会话，没有剩余会话时新建空会话并重新持久化元数据。

`AgentTurnPayloadV2` 至少包含：

```typescript
{
  version: 2;
  lastEventSeq: number;
  userMessage: { id: string; role: "user"; content: string; parts?: unknown[] };
  assistantMessage?: { id: string; role: "assistant"; content: string; error?: boolean; streaming: false };
  toolSummaries: { id: string; name: string; inputSummary?: string; resultSummary?: string; state: string; anchorMessageId?: string }[];
  diffRefs: { diffId: string; relPath: string; anchorMessageId?: string }[];
  failure?: { code: string; message: string; retriable: boolean };
  incompleteReason?: "app_closed" | "stream_interrupted";
}
```

	工具摘要恢复为折叠只读卡，不绑定实时执行态、不允许从历史重新触发；新写入摘要必须携带
	`anchorMessageId`，恢复时渲染到对应 assistant 消息后方，legacy 缺锚点才进入 fallback。
	DiffCard 只以 `diffRefs` 与 DE/WS 当前 diff 状态/投影合并展示；新写入 `diffRefs.anchorMessageId`
	必须指向本轮 assistant 消息，legacy 缺锚点可按 turn 的 assistant message 派生。payload 不得保存
	diff before/after/styleOps 快照；DE 找不到或已清理的 diff 不得默认恢复为 `pending`，只能只读展示为
	不可用。
`draft` 只表示未完成回合；重试时前端复用同一 `userMessage` 内容新建 `turn_id`，不得覆盖旧记录。

`block_refs` 与前端 `SelectionRef` 对齐，serde camelCase：

```rust
struct BlockRef {
    rel_path: String,
    block_id: String,
    start: Option<usize>,
    end: Option<usize>,
    text: String,
}
```

`start/end` 为块内纯文本 UTF-16 code unit 偏移区间（CharAnchor，A-ED-I-P-01 §4 /
A-SYS-I-P-01 RefInjection
`block_ranges`）；缺省时降级为块级选中文本引用，不得静默丢弃 `text`。

`references` 为新前端路径主通道，serde `tag="kind"` snake_case，字段 camelCase；覆盖
`doc` / `selection` / `session` / `memory` / `knowledge` / `template` / `url` / `long_text`。
当 `references` 非空时，前端不得再把同一引用重复塞入 `mentions/block_refs`；后端保留旧参数仅为兼容
历史调用。

`active_doc_content` 是兼容字段，必须与 `open_doc_snapshots` 中 `source=active_editor` 的同一路径内容一致。
以下完整采集要求仅为 v1 兼容契约；v2 按 §2.3 实施，不得静默将 v1 缺失字段视为 v2。
v1 前端发起代理回合前必须采集全部已打开文档的 OpenDocSnapshot：激活文档取当前 ED 编辑器实时序列化内容；
已打开非激活文档取 `EditSession.content`、`sessionVersion` 与 `contentHash`。不得用打开时的
`loadedContent` 旧快照作为代理回合主事实。active 文档读取有两种合法 source：`active_editor`
表示 ProseMirror 当前绑定已与 `relPath/loadSeq/editFormat` 对齐并完成实时序列化；`active_editor_session`
表示当前文档的 ED session LogicalState 已存在，但 ProseMirror binding 尚未就绪。后者仍是 LogicalState，
不是 DisplayState 反向定义。若已打开文档缺少 LogicalState、active live 序列化失败、
session 版本缺失、内容哈希缺失或当前编辑器锚无法定位，必须阻断本轮代理回合或投 error 卡；
active binding 尚未完成但目标 session LogicalState 已存在时，不得因此回退 DiskState，也不得阻断本轮；
应使用 `active_editor_session` 快照进入 AG 读取链。
不得退回 DiskState 读取。

AG 内部必须建立 `AgentReadContext`：先按 `open_doc_snapshots.rel_path` 命中已打开文档 LogicalState，
未命中且可信打开资源清单确认目标未打开时才读取 DiskState；v2 已打开但尚未采集的条目必须先取得
LogicalState，不能仅凭快照未命中回退。`ReferencePayload.doc`、`ReferencePayload.selection`、`read_doc`、
`search_text`、`ag.list_blocks`、`propose_edit` 的目标内容读取全部使用该上下文。`propose_edit`
指向其他已打开文档时，必须读取该目标文档自身的 OpenDocSnapshot，不得复用当前激活文档快照；指向未打开文档时
才允许读取目标文档 DiskState。

AgentEdit 对文档内容的读取只有一个运行时投影：`AgentEditableSnapshot`。该投影由 AG 读取层统一产出，
字段包括 `{rel_path, editable_kind, source, content_format, content, baseline?, session_version?,
content_hash?, blocks[]}`。活动富文档的 `blocks[]` 必须直接来自同次 ProseMirror
`OpenDocSnapshot.block_snapshots`，字段为 `{block_id,block_index,block_type,node_type,role,
parent_block_id,depth,ordinal,text,marks,block_attrs,node_json,fingerprint,capabilities}`；列表等容器
不得被展平为一个可写文本块。纯文本块保留旧的行级投影。当前编辑器实时内容、`read_doc`、`search_text`、
`ag.list_blocks`、`propose_edit`、ReferencePayload.doc 消费 BDocx 时必须复用该投影。BDocx 必须先经
DOC 编辑链转为 canonical HTML 后投影；原生 `.docx` 不得进入该投影，应返回 `DOC_NOT_BDOCX`。
未打开 HTML 的字符串扫描只作只读兼容；活动富文档缺 ProseMirror 层级块快照时返回
`AG_STRUCTURED_SNAPSHOT_REQUIRED`，不得从序列化 HTML 重新猜测写目标。
`propose_edit` 的 `block_id` 只能传块列表中 `[id=...]` 的完整不透明 id；纯数字块号必须
传 `block_index`。后端对数字型 `block_id` 做 `block_index` 兜底，但该兜底只用于防错，不作为推荐协议。
`propose_edit` 必须声明 `operation`：纯文本已有文档局部编辑使用 `replace_block`；活动富文档内容
编辑只允许 `block_ops + base + operations`，只可命中 `role=content` 且 capabilities 含
`replace_node` 的块。每项必须原样带回 blockId/fingerprint/expectedNodeType，并从 node_json
构造保持类型、blockId、attrs 的 afterNode。BDocx/富文档使用 replace_block 或 replace_document
返回 `AG_RICH_BLOCK_OPERATION_REQUIRED`。新建文档仍可用 `content` 创建路径。
既有文档的 `replace_document` 还必须通过主题/实体身份守卫；若新旧全文重合度极低，返回
`AG_REPLACE_DOCUMENT_IDENTITY_DRIFT`，视为疑似错文档或历史上下文污染，不生成 diff。
`propose_edit` 可携带 `style_ops`（StyleOp 数组，schema 见 A-ED-M-T-01 §5.1）：样式类修改必须经该字段
进入 DE 裁决，不得只用自然语言声明“已加粗/已改样式”。若模型当前 IntentResult revision 明确表达
`side_effect_intent=content_proposal`，但最终回答前没有成功 `propose_edit`，运行时必须在预算内把
“尚未产生 Proposal”作为可恢复约束回注；仍未产生时以结构化 incomplete/error 结束，不得投影为
“已修改”。该检查只消费模型语义事件与真实 Proposal 事件，不得重新引入关键词编辑分类器。
`style_ops` 在生成 PendingDiff 前必须按 A-SYS-I-P-04 BDocxCapabilityManifest 校验真实 mark 名、
attrs 与操作字段，并按同一 AgentEditableSnapshot 校验 blockId 和块内纯文本半开区间。未知 mark、
错误别名（如 `sub/sup`）、非法 attrs、错误 blockId 或越界/空 range 必须返回
`AG_STYLE_OPERATION_INVALID` / `AG_STYLE_ANCHOR_LOST`，不得持久化 Diff。

成功的 `propose_edit` 必须先通过 `ToolResult { tool_name: "propose_edit" }` 返回后端权威
`DiffProjection` JSON，再发送 `DiffProposed` 通知。`DiffProjection` 至少包含
`{diff_id, proposal_batch_id, group_index, group_count, rel_path, patch_kind, block_id?, block_index?, before_text, after_text, location_label,
draft_mode, snapshot_source, base_session_version?, base_content_hash?, style_ops?, block_ops?}`，其中 before/after
必须来自同一 `AgentEditableSnapshot` 的目标块或显式 `replace_document` 全文基准。`draft_mode`
枚举为 `current_editor / open_session / background`：目标是激活文档时为 `current_editor`；目标是已打开非激活文档时为
`open_session` 且必须携带 session 基线；目标未打开时为 `background`。前端不得再从 `tool_request.params`
或当前编辑器尾部内容推测 before/after。同一 `propose_edit` 可返回一个 ProposalBatch 内的多个
DiffProjection：不连续或可独立裁决的块组各自一个 diff_id，连续且语义不可分的相邻块可合并；每个投影
独立进入 SM-DE-01。缺少任一权威 DiffProjection 时必须投 error 卡（`DE_DIFF_PROJECTION_MISSING`），
不进入 ED 草稿链。

**三终态映射**（BR-SYS-STATE-002）：完成 → `Done`；用户中断 → `Done { stop_reason: "cancelled" }`（无半落盘）；错误 → `Error`。
AG 历史持久化投影：完成→`completed`；`Done(cancelled)`→`cancelled`；门禁拒绝→`gate_rejected`；
`Error`/模型或工具链错误→`error`；命令发起后未到任一终态即退出/崩溃→保留 `draft`。
同一 `turn_id` 的 Done/Error/cancelled/gate_rejected 由 terminal_latch 首次写入即锁定；后续任何终态事件
必须被拒绝和记录诊断，尤其网关 Error 不得被转换为 `RoundOutcome::Done` 后再投 Completed。

**前端消费映射**（PI-AG-10F，`agStore`/`deStore`）：`Chunk`→`appendToMessage`、`ToolRequest`/`ToolResult`→工具卡片；
成功 `ToolResult(propose_edit).projections[]`→按 ProposalBatch 缓存完整权威 DiffProjection 集合，随后
核对全部 `DiffProposed` 的 proposal_batch_id、group_index/group_count 后一次 fan-out 到消息流。`current_editor`
同文档同批结构化多卡必须收齐后聚合 operations，只提交一次 ED 前向事务，再把各卡标记为已预览且
保持 pending；不得逐卡应用导致兄弟卡因整篇版本推进而失效。`open_session` 只处理其受支持的单组或可
原子聚合载荷，`background` 等待人类接受后落盘；异常投 error/expired 卡。各卡接受/拒绝仍为独立
SM-DE-01 事件，反向只作用于本卡目标；
`Done`→`finishMessage`、`Error`→`pushError`。

**关联命令形状**（同属契约，前后端对齐）：`ag.cancel_turn(turn_id)`（前端关闭 channel）；产出落
`de.generate_diff`→`DiffProposed`；当前编辑器草稿路径裁决经 `de.accept_draft_diff`/`de.reject_diff`，
后台文本/.html 路径仍可经 `de.accept_diff`/`de.reject_diff`（归 A-DE-I-P-01，本文不重定义）。既有
BDocx 修改的磁盘内容是 docx 字节，未应用到当前编辑器 HTML 草稿的 BDocx diff 不得走后台 raw apply；前端应投
`DE_BDOCX_DRAFT_REQUIRED`，避免把 HTML 当 docx 字节写入。

**冻结约定**：本 schema 一经冻结，字段增删须前后端**双侧同步**并回写本节；历史桩或测试事件不得反向定义当前 wire contract。

### §2.1.1 1.0 内部运行契约

以下对象不作为前端必须解释的 UI wire，但属于后端模块间冻结契约，必须版本化并可由 Trace 观察：

```text
IntentResultV2
  revision / source_event_seq
  goal / intent_type
  target_candidates[]
  side_effect_intent: none | content_proposal | structure_plan
  ambiguity: none | non_blocking | blocking
  required_context[] / confirmation_points[]
  // 不含 allowed_tools，不是授权对象

TurnEventV1 (TERM-AG-022)
  event_id / turn_id / seq / occurred_at / kind / payload_version / payload

EvidenceLedgerV1 (TERM-AG-023)
  turn_id / through_seq
  evidence_items[]: evidence_id, rel_path, source, coverage, version_or_hash, source_event_id

ModelFinalEnvelopeV2
  answer_markdown
  findings[]?: statement, evidence_ids[], uncertainty?

TaskRunProjectionV2 / TaskPlanProjectionV2 / TaskStepProjectionV2
  task_run_id / source_turn_ids[] / through_seq / goal / status
  observed_steps[] / waiting_on[] / current_route_revision? / candidate_steps[]
  // 不含 required_grant、执行游标或执行命令

ProjectReportV2 (TERM-AG-021, 已退场 / 仅保留 SYS 历史线缆兼容类型，AG 不再派生或下发)
  version=project-report-v2 / turn_id / evidence_through_seq / requested_scope[]
  read_items[]: rel_path, source, coverage, evidence_ids[]
  unread_items[]: rel_path, reason
  findings[]: statement, evidence_ids[], uncertainty
  uncertainties[]

兼容读取期的 IntentResultV1（只读迁移，不得用于授权）
  intent_type: answer | inspect | search | analyze | edit | create_document | organize_workspace | clarify
  target: active_document | selection | explicit_document | workspace | none
  mutation: none | content_proposal | structure_operation
  ambiguity: none | non_blocking | blocking
  required_context[]
  allowed_tools[]

AgentContextFactsV1 (TERM-AG-020)
  version=agent-context-facts-v1 / workspace_id / turn_id
  active_doc? / open_docs[]: rel_path, source, edit_format, content_format, dirty, baseline?, session_version, content_hash
  selections[]: rel_path, block_id, start?, end?
  proposal_facts[]: diff_id, rel_path, state

PromptDataEnvelopeV1
  source_kind / provenance / freshness / trust_level / content_hash / token_estimate / content(data-only)

PromptPackageV2
  runtime_version / intent_revision / context_trace_id / capability_grant_id / tool_manifest_hash / estimated_tokens / messages

CapabilityGrantV2
  grant_id / turn_id / computed_at_seq / allowed_tools / readable_scope
  explicit_edit_targets_hash / permitted_effect_paths / format_capability_hash
  dynamic_capability_hash / decision_receipt_ids[] /
  budgets{maxReadToolCalls,remainingReadToolCalls,maxWriteToolCalls,remainingWriteToolCalls} /
  expires_after_tool_call
```

`CapabilityGrantV2` 在每次工具请求前按当前事实重新计算，动作结束即失效；IntentResult、TaskPlan 和兼容
IntentResultV1.allowed_tools 不参与授权。注册表中存在但当前 grant 未包含的工具必须拒绝，Prompt/tool
manifest 只投影 provider 调用前计算的工具集。TurnEvent 持久化不可变事实；其余 projection 可重建。
成功只读 ToolResult 的 `evidence_ids` 由运行时生成并与 EvidenceLedger 同源，模型不可自定义。
自 Wave 3（AG-WAVE3-FIX-01）起，运行时不再派生或发射 `project_report` 安全事件，历史库中遗留的 `project_report` 事件由 `list_safe_events` 静默忽略；底层 `EvidenceLedger` 继续保留。
默认不持久化额外用户正文副本、密钥或模型隐藏推理。

#### 完整工作流与失败交付（AG-WORKFLOW-COMPLETION-01）

人类2026-10-24批准的增量：任务结果、专业效果与交互交付分别记录。错误不是成功；执行停止后先冻结证据和逐项效果，再输出运行核心的最小结果说明，最后提交唯一error终态。模型解释只在原Gate、期限和预留额度允许时进行，不能作为失败交付的必需依赖；核心说明不调用模型/工具、不授予权限、不证明无效果。取消不追加模型调用；断开的Channel通过持久事件补流，不重放执行。

新回合模型直接提交已授权业务工具调用，首个调用的`_binderTurn`承载响应级control，schema仍来自现有工具注册表；业务执行仍逐项计算grant。其余调用无需重复控制；多项仅限相互独立的只读调用，涉及计划、提案或裁决时整组只允许一项。旧在途/历史保持冻结版本边界。读取/分析/待授权创建/已授权恢复分别核对完成范围，report_only不能被展示为整项业务完成。

确认后的初始内容检查点必须核验已确认冻结计划、原workspace/session/turn/operation、当前资源和Diff身份，不以TaskRun展示状态作为授权。创建内容与其他资源组合时，后续非创建操作等待绑定初始内容真正保存；等待不自动接受/保存，用户保存事件才触发原冻结依赖的重验。源对象漂移或原回合取消/终结时不得继续，重复确认不重放。失败补偿只报告实际覆盖范围；前端失败必须持久结算原AgentTurn，不遗留永久draft。

| 契约 | 当前实现与约束 |
|---|---|
| 新工具传输（历史兼容） | 新回合采用 `native-business-tool-v1` 原生暴露 grant 允许的业务函数；v1.53/v1.54 基线已免除 `_binderTurn` 必填与 `<binder-turn-control>` XML 封套（历史或可选携带的 `_binderTurn`/`<binder-turn-control>` 仍做静默提取与畸形开标签剥离兼容，不污染可见正文）。不暴露 `binder_tool_batch`，不额外扩大能力 |
| 同链有限纠错 | 拒绝仅回注冻结协议对应说明；新回合不提示旧`binder_tool_batch`提交方式，不回退到批次或其他执行器。控制封套与参数错误分别累计纠错、各有上限，成功调用不清零；纠正响应仍重进同一解析、Gate/grant和执行链，受总模型调用上限约束 |
| 空文档与参数纠正 | create_document必须提供确认前冻结的非空initialContent；空HTML正文使用合法空页面骨架，不传空串或空白。缺失/无效载荷明确返回字段与约束，保持rejected/blocked/not_started；仅在原剩余额度内以新调用ID修正参数，不能重复已执行操作。失败说明仍须合法final/clarify控制，不能把无封套正文自动补成模型结论 |
| 本地明文诊断 | 开发模式显式MODEL_IO开关可记录模型实际请求与归一化返回；长记录分为有唯一记录ID、序号/总数、UTF-8总长度和SHA-256的短行，完整重组才能作为原文证据。默认关闭、不记录系统密钥/认证头，不持久化额外正文到运行数据库。上游只记录参数指纹/字节数与固定帧错误类别，不记录隐藏推理或供应商密钥 |
| 执行前拒绝证明 | 防重放不能仅按包装器名称推断效果。只消费原回合内部生成、同workspace/session/turn/toolCallId/toolName唯一匹配的完整ToolCallReceiptV1：rejected/blocked/not_started、有failure、无references/evidence且respond_blocked，才排除该请求的副作用风险。缺失、冲突、在途/未知效果及已产生非只读效果仍保守停止工具；这不是授权或自动重放 |
| 格式诊断 | 新回合直接按各业务工具schema与响应级语义守卫校验；旧批次回合保留既有typed反序列化和安全路径诊断。诊断不输出坏值、未知键名或serde原始消息 |
| 调用组边界 | 新回合同一模型响应多项仅独立只读；提案/确认/资源计划必须单项，不能跨越预览或确认依赖。旧批次回合仍按冻结的1–16项契约解析，不作为新回合回退路径 |
| 执行与回注 | 新回合每个原生业务工具ID各有原生结果和独立grant、结果及证据；旧批次回合保留虚拟子调用及聚合Provider结果的历史投影，预算计量与实际发送投影同源 |
| 版本 | 原AgentTurn记录`transport_protocol_frozen`。新回合`native-business-tool-v1`；既有`binder-tool-batch-v1`回合与无版本的在途legacy回合按各自冻结协议续行；旧历史不重写，仍走同一生产执行守卫 |
| 部分交付 | 沿用IntentResult/候选route与completion.reason逐项说明当前读取/分析、待授权清单、恢复计划的范围；候选不等于已执行；completion不授予创建/保存权限 |
| 失败交付 | 内部`interaction_result`保留成功/失败工具数、操作组状态、未结算/未知效果数；用户收到核心chunk再收到原始error，不伪造done；本实现确定性收尾不新增模型请求 |
| 保存等待 | 回执`final_status=awaiting_content`；ack返回`awaiting_save`；明确显示等待保存并提供“核对已保存内容并继续”。保存事件与显式核对均重新走同一原决策，不重放已完成项 |
| 拒绝/取消/重启 | 拒绝经基线守卫补偿并结束原等待；取消不续办；重启只记录Interrupted，不恢复旧确认权限；保存等待入口只属于本进程活动身份 |

宿主后处理失败通知：`ag.finish_operation_interaction({workspaceId,sessionId,turnId,requestId,code})`仅供客户端完成已确认资源请求的错误收束，不在模型工具清单。code只接受受控的切工作区/确认效果未知超时/后处理失败；通过DB核对完整原身份、已confirm计划和活动裁决等待。只追加原回合结果/终态，不读取/修改资源、不撤销确认或重放；已有终态原样返回。允许报告已离开的原workspace，因为这不是跨workspace执行授权。客户端通知与补流有2秒交付保护，超时保留未知状态和原错误，不重复发送操作；真正数据库/进程不可用仍不保证消息必达。

旧Completed计划本身及原资源历史均不反写；补偿追加新历史、最新组合回执表达失败/部分效果。仅当前AwaitingContent等非终态经合法ItemFail/Compensation转移结算，用户说明消费最新回执而非把旧资源Completed当整组成功。

日志只记录版本、固定原因/阶段、ID、数值、哈希；不输出完整Prompt、控制原值或文档正文。确定性失败说明不依赖Provider可用性；数据库或窗口连接本身不可用时仍须诚实报告投影/交付失败，不能承诺故障基础设施下必达。

#### 原生多工具控制来源与兼容（AG-TOOL-CONTROL-COMPAT-01）

同一响应主控制唯一：存在合法文本控制时取文本，否则取首个含`_binderTurn`的工具。工具无需重复填写控制；新直接工具响应的独立只读调用中，
后续副本若存在仍须独立合法且`nextAction=tool`，但不作为新的任务级意图；其字段差异仅记录固定字段名，主控制及各项业务参数原样保留。
这一兼容只适用于运行时已验证的只读直接工具组；有副作用工具和历史冻结协议仍严格要求副本的动作、意图类型、目标候选、副作用意图、歧义、上下文需求、确认点一致，
仅`intent.goal / route.summary / route.steps`允许不同。该兼容不修改参数、不扩大grant、不覆盖已解析控制、不放行畸形副本，
也不合并或执行副本路线；无主控制、非法副本、非只读组的实质控制矛盾仍整批未执行。纠错额度按回合累计，成功不清零。协议诊断应包含固定 reasonCode、fieldPath、controlSource、toolIndex；实质冲突另含
`conflict[{field,expected,actual}]`：枚举给字面值、数组给数量、文本类只给“<文本已省略>”。
反序列化不能精确定位时明示 `$control`，不从原始异常回显用户值或未知键名，不伪称已确定具体字段。

#### 执行额度与动作交接（AG-ACTION-HANDOFF-BUDGET-01）

`binder-turn-control-v1` 保持兼容；`final` 可选 `completion:{status,reason}`。status 仅允许
`report_only / blocked / no_op / partial`，reason 非空且最多 2000 字符；tool/clarify 不接受此字段。
该字段是模型阶段判断，不是授权或已修改凭证，不接受 `waiting/awaiting_confirm`。
资源请求没有真实计划时，普通 final 在正文展示前拒绝并进入原有共享有界纠错；模型应生成
`plan_workspace_operation`、提出阻断性澄清，或如实声明阶段结果。已成功产生的同回合计划回执在续行时保留，不能再次强制生成计划。

Agent 执行侧**不存在模型轮次、只读/写入工具、纠错或收尾预留额度**；回合只由模型 `final`/`clarify`、
真实错误或用户取消结束。运行时不再冻结或暴露 `ExecutionBudgetPolicy`，`CapabilityGrant` 也不再携带
`budgets`。仍保留的只是硬边界：Prompt token 容量、单工具结果 12,000 字符、`read_doc`/`list_blocks`
分页、`block_ops` 单卡 64 操作/64KB、`propose_edit(blocks)` 12,000 字符（原 `write_content` 已并入 `propose_edit`）、单 session 单活回合、待裁决
DecisionRequest、`AG_EFFECT_PENDING` 与各时间期限。这些边界防止上下文溢出或副作用失控，不是执行次数额度。
`done.stopReason` 不再出现 `budget_exhausted`；未完成任务按真实 completion/终态结算。

`done.stopReason=report_only/blocked/no_op/partial` 表示上述阶段结果，不创建裁决等待、不表示接受或保存。

前端保留阶段原因并从真实事件恢复；额度收尾显示“继续未完成部分”。该按钮仅在原回合证据完整且只读时
创建新回合、重新核验上下文和 Gate；不复用旧执行身份/裁决。有修改/未知工具/提案/裁决记录时拒绝自动续办，
要求先核对效果后明确发起下一请求。它不是任意任务的断点重放或后台自动恢复。

### §2.3 v2 通用准入、按需上下文与独立验证（P00）

**状态**：P03 已开始接入生产 v2 DTO、准入和宿主回传；当前验证结论见开发计划 §14.12，不以本节登记提升 G5。共享字段唯一来源为
A-SYS-I-P-01 §3.1.1，状态转移为 A-AG-M-S-01 §2。v1 完整快照路径与历史读取保持原解释。
v2 不新增产品 Profile；前后端通过显式 facts version 选择契约，在同一运行核心汇合，禁止两套执行真值。

| step | actor | input | action/output | next / exception |
|---|---|---|---|---|
| 1 | UI→AG | 当前输入、workspace/session/turn、RuntimeProfile、显式引用 | 冻结 activeTarget/openResources 身份与可用性，持久化输入 | 身份无效拒绝；无关文档 loading 不拒绝 |
| 2 | AG | AgentContextFacts v2、当前输入、必要历史 | 组装轻量 PromptPackage；专业正文未激活时不注入；经过真实 Gate | 非法版本/身份、预算失败→TurnError |
| 3 | 模型→AG | 现有工具请求或可见上下文需求 | 核心校验协议/工具参数，专业适配核验读取范围与就绪性 | 需求不等于授权，不按关键词预判写权限 |
| 4 | 专业适配→AG | 冻结目标、当前版本、需要的内容/结构 | 按需采集 LogicalState，记录新 contextRevision；核验后才执行读取/提案 | stale/unavailable→明确 ToolResult 或必需装配失败，不走旧磁盘兜底 |
| 5 | AG | ToolResult/专业回执、当前事实 | 按现有状态机重新装配并 Gate；每次执行重新 grant | 不直接由 TaskPlan 调度、不自动重放 |

**必需与可选**：显式引用必须保留选择及可用性事实；合法未就绪引用可作为元数据让模型解释缺口，
不能伪称已读或作为编辑锚。纯对话和 workspace_glob 不要求文档正文；一旦动作需要正文/Block，
必先取得有效快照。采集等待处于当前 Assembling 或工具 Executing 的有界操作，由取消信号及配置期限约束；
期限届满返回明确 unavailable/错误，不新增无期限后台轮询。人工补充/裁决继续使用既有等待态。

**目标稳定**：activeTarget 在提交时冻结；切换标签不重定向。继续必须携原 session/turn/task/request 身份，
在使用资源前验证当前版本；旧 selection 和旧回执不能作用于新内容。资源清单而非快照命中决定 opened 状态。

**兼容**：实现期将 `agent_context_facts` 改为受 version 分派的输入，v1 进入严格校验适配，v2 进入按需路径；
`active_doc_content` 在 v2 未取得内容时允许省略，已提供则必须与对应 ready 快照一致，绝不作为兜底。
重放旧事件只恢复事实；不把 v1 draft 转成 v2 活动执行。前后端仅一侧支持 v2 时显式不支持，不自动降级。

**P03 物理接线（2026-09-20）**：`ag_start_turn` 新增可缺省 `onContextRequest` 专用 Channel；
v1 旧调用不需要该 Channel，v2 的内容操作缺通道时返回 `AG_CONTEXT_HOST_UNAVAILABLE`。
请求为 `{requestId,workspaceId,sessionId,turnId,contextRevision,paths,allDocuments}`；宿主经
`ag_supply_context({response:{requestId,facts,snapshots}})` 回传完整 v2 事实及仅本次需要的快照。
`requestId` 为运行时生成的 UUID；响应必须匹配待处理项的四项身份及精确 revision，一次消费。
采集最多等待 5 秒，取消检查间隔最多 20ms，阻塞等待不占用异步执行线程；超时、取消、Future 丢弃后清除待处理项，
迟到/重复/跨身份响应拒绝。回传正文不写入安全 TurnEvent，不进入全局核心提示词；ContextFrozen 仅记录版本/身份/可用性与证据元数据。
初始请求不采集无关活动正文；显式选区按需核验。工具采集先过权限预检，随后仍计算并消费独立的真实执行 grant。
`read_doc/list_blocks/list_tables/list_images/search_text/propose_edit` 请求所需事实；纯对话、list_docs、workspace_glob 不请求正文。
每次有效采集追加 revision；恢复原 AgentTurn 要求 revision 大于已持久化版本且 activeTarget 相同。
打开资源清单来自文档标签及活动路径，不能以 ED 保留的已关闭缓存代替；本 turn 曾打开后关闭的路径保留 unavailable，不能改走磁盘。
读取失败不表示专业修改成功；资源不可用的安全工具结果附稳定错误码与重新提交提示。

**确认/回执**：DecisionRequestResolved 只消费对应 requestId；按钮 Promise、迟到事件和 finally 只能
清理自己的 session/turn/request。确认 A 后产生 B 时，A 收尾不得删除 B。DecisionBar 保持 Composer 上方
固定区域，消息历史保留来源与裁决；当前会话只操作有效请求。专业预览继续区分提案生成、预览 applied/failed、
ack 接受/拒绝、continuation 启动/失败；失败必须有可见原因和下一步，不只清空 loading 或打印 console。
重复 ack 不重复启动；预览继续不等于接受，也不等于保存。专业状态由 DE/ED/WS 回执证明。

P06 实现登记（2026-09-22）：DecisionBar 的 busy/error 绑定 session/turn/request，提交回执写原会话；
请求清理使用三项精确匹配，按钮 finally 只清理自己安装的动作对象，终态只清理原 AgentTurn 的动作。
服务在同一 requestId 提交期间拒绝重复调用（AG_DECISION_IN_FLIGHT），结束或失败后释放在途锁；
仅保有原等待身份的请求可继续原 AgentTurn。工作区切换后的迟到结果拒绝在新工作区投影/继续
（AG_DECISION_CONTEXT_CHANGED）；若裁决已成功，错误明确标记 decisionResolved，不把它说成未执行。
旧调用未传 sessionId 时在 store 入站时固定会话，只保证入站之后不随活动会话漂移；不替代上游来源绑定。
自动化状态见计划 §14.18；不承诺页面重启自动恢复或后端副作用重放，不修改确认权限与保存语义。

**测试边界**：确定性模型响应只能替换传输源，字节分片/非法 JSON/缺结束必须经过生产解析与核心；
如需受控 Gate 响应，只能在测试注入边界替代外部服务，不能删除 Gate 检查，不作为真实订阅通过证据。
测试能力必须显式 test 标识且默认关闭，不允许覆盖生产工具或授予额外权限。真实 workspace_glob 和纯文本
能力持续验证契约；核心套件不得初始化复杂编辑器、DOCX 转换或外部转换器。测试入口必须仅在开发/测试构建
可用；不提供任意生产正文录制、用户库修改或通用脚本执行入口。具体 command 注册由 P02/P08 Scope 定义。

## §3 工具调用回注接口（AG-TOOL / SM-AG-02）

| 接口 | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `ag.tool_result`（内部记录） | turn_id、tool_call_id、执行结果/失败、运行时生成的 evidence_ids（只读成功时） | 追加 ToolResult TurnEvent；从成功只读结果重建 EvidenceLedger；原回合返回 Assembling | 工具未注册/当前未授权/越权→记录拒绝（不执行）；模型自定义 evidence_id → 丢弃 | SM-AG-02 ToolValidating；BR-AG-STATE-002 |

> 工具执行在回合内编排：只读类工具（读/搜/块读取）经 workspace 限界后统一产出
> `AgentEditableSnapshot`，BDocx 走 DOC 编辑模型而非 WS UTF-8 文本读取；
> 工作区资源工具（创建文档/文件夹、删除、重命名、移动、恢复）只调用 `ws.plan_operation` 生成
> WorkspaceOperationPlan，并通过 DecisionRequest 请求前置授权；确认后原 AgentTurn 的运行时 effect handler 调用 `ws.execute_operation`。
> 它们不生成 DiffCard，也不得直接调用低层 `ws.create_* / delete_* / rename_doc`；
> **写意图工具不直写**——产出修改建议走 `de.generate_diff`（X-FORBID-006）；循环上限/中断由
> SM-AG-02 管理，达上限 LoopAborted。确有资产/锚/动态能力阻断时，`edit_blocked` 返回
> `{status,code,reason,documentModified:false}`，可诚实结束编辑回合而不追加 `AG_EDIT_TOOL_REQUIRED`。
> DecisionRequest 必须引用 plan_id、冻结摘要、影响和基线，模型参数不能伪造确认。
> 用户明确新建文档时生成 CreateDocumentBundle：初始内容在确认前生成；确认后先执行资源创建，再以
> operation_id/origin 调用 `de.generate_diff` 投影初始内容。
> 每次工具结果记录后先回到 SM-AG-01 Assembling；若要再次调用 provider，必须重建 PromptPackage 并取得
> 新的真实 GatePassed。首轮或上一轮 GateOutcome 不得复用，门禁拒绝/错误结束当前循环并投影 Error。

| 工具 | 参数（语义） | 结果 | 权限 | 约束 |
|---|---|---|---|---|
| `plan_workspace_operation` | operation intents（create/delete/rename/move/restore）、目标与来源 | plan_id/summary/impact/baselines | StructureWrite | 只生成不可变计划与 DecisionRequest，不执行磁盘操作 |
| `import_image_asset` | source_path | assetId/sourcePath/sourceHash/mediaType/byteSize/sourceFilePreserved | StructureWrite | 仅 workspace 相对 PNG/JPEG；受控根内复用，否则复制到图片根 imported 子目录；不得移动或删除源文件 |
| `edit_blocked` | code、reason | 结构化阻断结果 | WriteIntent | 仅真实无法安全提案时使用；不修改文档、不生成 Diff |

`execute_workspace_operation` 不是模型工具：仅 SM-AG-01 在收到与冻结 plan 匹配的真实 confirm 回执后调用
WS，WS 仍执行重验、幂等和 fail-fast 补偿。ProjectReport 也不是模型工具：运行时从 EvidenceLedger 与
最终回答派生，工具清单不得注册或暴露 `report_project`。

## §4 局部修改/辅助续写接口（AG-ASSIST / SM-AG-03）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `ag.request_assist` | request_id、assist_kind（autocomplete/inline_assist）、编辑上下文（DocRef、blockId、字符锚、位置/选区/光标、触发前后文指纹）、instruction、prefix、base_text（局部修改 refine=上一轮候选） | autocomplete 严格返回 3 candidates；inline_assist 返回 candidate；失败为空并可携内部 `failure_reason` | 新请求覆盖旧请求（旧 request_id 返回后由前端丢弃）；候选不足 3 条/无订阅/断网/失败→**静默空候选**（不报错）；`failure_reason` 仅供诊断/测试，不直接暴露给普通用户 | SM-AG-03；BR-AG-STATE-003（每次过门禁，无例外） |
| `ag.finish_assist` | request_id、event（accept/dismiss/anchor_lost） | ok | 仅广播 SM-AG-03 终态；不修改文档、不触发模型调用 | SM-AG-03；BR-AG-STATE-003 |

> 候选呈现经 `ed.mount_decoration`（装饰层）；**采纳经 `ed.apply_edit`**（作为用户编辑操作进
> 编辑模型，驱动 SM-ED-01 edit→脏态，非 AI 直写）；忽略/继续输入经 `ed.dismiss_decoration` 复位。
> 结果返回和采纳前均校验 request_id 与 DocRef/blockId/字符锚/触发前后文指纹；锚失效或旧请求返回时丢弃候选。
> 前端默认 450ms 防抖后再调 request_assist；采纳、忽略/关闭、锚失效必须调用 finish_assist 回写终态。
> autocomplete 的候选解析允许兼容纯 JSON 数组、fenced/多行 JSON、`{ candidates: [...] }` 包装和编号/项目符号文本；
> 解析后仍不足 3 条时返回空候选 + `failure_reason=parse_underflow`，前端保留轻量空态但不展示半候选。
> `failure_reason` 是内部诊断字段，不弹普通错误；但 requestAssist service、assistStore 与 overlay 诊断点必须保留该值，
> 不得在 Editor 层统一吞成无原因空态。invoke 异常由 service 映射为 `failure_reason=invoke_error`。

### §4.1 文档块读取接口（agent 编辑定位 / 样式投影，PI-ED-10/11 联合承接）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `ag.list_blocks` | DocRef、open_doc_snapshots? | 纯文本返回行块；活动富文档返回 `{block_id,block_index,block_type,node_type,role,parent_block_id,depth,ordinal,text,marks,block_attrs,node_json,fingerprint,capabilities}` | 文档不存在/越界；活动富文档缺结构快照 → `AG_STRUCTURED_SNAPSHOT_REQUIRED`；原生 docx → `DOC_NOT_BDOCX` | agent 层级语境、结构化内容/样式动态能力与精确节点基线 |

> 投影 schema 的单一来源在 A-ED-M-T-01 §5.1（ED 定义、AG 承载读取面）；写侧（StyleOp）经
> `ed.apply_edit`（A-ED-I-P-01 §4.1），落盘分流按裁定 D-3（回合产出→DE diff / 显式内联→用户编辑）。
> BDocx 的非当前文档读取必须先经 AgentReadContext：已打开时使用 OpenDocSnapshot，未打开时经 DOC 编辑链转为 HTML 后再分块；原生 `.docx` 不支持 `ag.list_blocks`，
> 应回 `DOC_NOT_BDOCX`，避免把二进制 docx 当 UTF-8 文本或可编辑块列表处理。
> 锚有效期 = 编辑会话内（BR-ED-DATA-004）：文档重开后 blockId 重建，agent 须重新 list_blocks。

#### §4.1.1 模型只读工具的有界返回（P05）

本节针对模型工具 `read_doc/list_blocks`，不改变上表 IPC `ag.list_blocks` 的完整块投影接口。

- `read_doc(path, view?, cursor?, limit_chars?, blocks?, expected_hash?)` 默认为正文阅读视图（`view=text`）。返回去除编辑标记的正文 `content`、原来源/版本元数据、`source_content_format`、`version_hash`、`offset/end_offset/next_offset/next_cursor/total_chars/complete/has_more`；HTML 保留段落及表格行列分隔，不重复容器与子节点正文。模型侧正文续页只将 `next_cursor` 原样传回 `cursor`，第一页省略；游标绑定路径和版本，版本变化返回 stale，不得猜测偏移。`limit_chars` 默认/最大10,000，实际每页还按原序列化安全上限收缩。结构/块读取可单独提供 `expected_hash`，不能与正文游标混用。长单段允许明确分片，但绝不截断 JSON 或编辑节点。
- `read_doc(path, view=structure)` 保留原完整 content 与元数据；原 `read_doc(path, blocks=[...])` 默认保留结构视图，返回所选块的完整 node_json 等字段且省略全文。需要编辑节点时沿用此接口；任一块不存在即 AG_READ_BLOCK_NOT_FOUND，不返回部分成功。结构视图不能使用正文分页参数；正文 view 不与 blocks 混用。
- `list_blocks(path, cursor?, limit?)` 返回轻量目录、`offset/total_blocks/next_offset/next_cursor/complete/version_hash`。第一页省略 cursor；后续页只将上一页 `next_cursor` 原样传回。默认 limit=20，范围1～50，为每页条目数上限；容量不足时减少完整条目，不截断条目。complete只表示本次目录覆盖全部块，不表示正文已读；末页不等于全目录返回。
- 已知标题、占位句或关键词的精确块定位先使用现有 `search_text(query)` 返回的 `block_id/block_index`，再以 `read_doc(blocks)` 取目标完整投影；`list_blocks` 用于确需遍历目录结构的场景。搜索结果仍是片段证据，不能当作目标块已完整读取。不存在上一页实际 `next_cursor` 时不得猜造游标；非法游标继续拒绝。
- `version_hash` 为完整 AgentEditableSnapshot 序列化的 SHA-256；`read_doc` 的结构/块读取也接受 `expected_hash`。模型侧分页游标包含偏移、路径摘要和该版本哈希，不是授权凭据；版本变化返回 `AG_READ_VERSION_STALE`，重新定位，不将新旧页拼作同一版本。冻结历史调用的 `offset/expected_hash` 仍按原契约校验，但不再出现在新模型分页 schema 中。此 hash 不替代编辑提案原有 contentHash/sessionVersion/fingerprint。
- 只读结果按 JSON 字符串再次序列化后的字符数限制在运行时单次上限内，当前为12,000，不扩大该限制。正文阅读按容量成页；显式结构结果仍在超限时 AG_TOOL_RESULT_TOO_LARGE，编辑节点不可截断。目录页过大应减小 limit；大结构块可用正文视图阅读，但不等于取得可编辑完整节点。其他只读列表超限仍明确失败，不保证均支持分页。
- 只有成功结果才能登记证据：正文单页从0覆盖至末尾（complete=true）或完整结构读取为 full_document；任何部分页（包括末页）及选块为 selected_blocks，目录为 structure_index。正文证据的覆盖范围同时记录 offset/end_offset/total_chars，跨页不自动升级全文；版本绑定成功返回值，不二次读取磁盘替换版本。分页是新的只读 ToolCall，仍受原授权、调用/Prompt预算和取消约束，不是自动重试或后台执行恢复。

兼容：原 path 和 blocks 参数保留；需要原HTML/编辑模型全文须显式 view=structure，默认正文的 content_format=text 不可作为HTML编辑基准。IPC 块读取、授权、编辑和保存契约不变。本限制约束返回规模，不承诺底层文件读取内存有界。

### §4.2 富文档 BlockOperation

`propose_edit(operation=block_ops)` 仅接受当前活动 HTML LogicalState。`base` 必须精确匹配当前
`sessionVersion/contentHash`；operations 必须非空、不重复，并同时满足当轮 manifest/schema 与执行 guard
给出的有效上限；接口文档不另设数字。后端先校验
动态能力、fingerprint、expectedNodeType、blockId/attrs 保持和受控 inline/mark Schema，再从可信
快照补齐 beforeNode。任一项失败整批不生成 PendingDiff；成功后以 `patch_kind=block_ops` 和完整
beforeNode/afterNode 投影给 DE/ED，不生成替换后的 HTML 字符串。

## §5 上下文组装对接（AG-TURN / BR-AG-DATA-001，仅索引）

回合上下文来源（组装在 ag.start_turn 内部完成，限界 X-FORBID-004，显式注入优先保留）：

| 来源 | 供给 | 文档 |
|---|---|---|
| 已打开文档 | `open_doc_snapshots` / `AgentReadContext` / `AgentEditableSnapshot` | 本文 §2.1、A-SYS-I-P-01 §3、A-ED-I-P-01 §4 |
| 未打开文档 | DiskState 读取结果 / `AgentEditableSnapshot` | 本文 §2.1、A-WS-I-P-01 §3、A-DOC-M-T-01 §2 |
| 输入引用 | REF ReferencePayload / 注入载荷 | A-REF-M-T-01 §4、A-REF-I-P-01 §2.1 |
| 用户明确选择的项目记忆 | REF/AST 归一的 data-only ReferencePayload | A-AST-M-D-01、A-REF-M-T-01 |
| 知识库/模板 | `agent-edit-1.0` 不自动召回、不自动注入 | R-CORE-X-D-02 §3 |

> 本文只定义 AG 消费入口；项目记忆必须有当前 workspace 的用户明确选择事实，工具注册或存在资产不构成注入授权。

## §5.1 BDocx 表格语义工具（AG-TURN）

`list_tables(path)` 仅接受当前活动 BDocx HTML 编辑器会话，返回 `sessionVersion`、`contentHash` 与每张表的
`tableId`、`fingerprint`、行列/跨度、`columnWidths`、每个逻辑单元格的 `backgroundColor`、可执行能力及可移动方向。代理修改表格必须先读该投影，
再调用 `propose_edit(operation=table_ops)`，原样带回基准版本与目标锚；不得传原始 HTML。

`operations[]` 仅允许增删行列、首行表头、合并/拆分、纯文本单元格写入、文档流上/下移动和
`set_cell_background`。该底纹操作的 `color` 只接受不透明 `#RRGGBB` 或 `null`，合并单元格只接受
左上锚；它只改节点属性，富内容子树必须保持。后端以会话、内容哈希、表格指纹、坐标范围、动态能力
五重验证；富内容单元格拒绝 `set_cell_text`，不得降级为纯文本。
代理拿到 `AG_TABLE_OPERATION_UNAVAILABLE` 或 `AG_TABLE_RICH_CELL_UNSUPPORTED` 时必须重新读取表格或请用户手工处理。
列宽仅允许人工在编辑器中直接拖拽，当前不作为代理操作，也不承诺 DOCX 往返保真。

## §5.2 BDocx 图片语义工具（AG-TURN）

`list_images(path)` 仅接受当前活动 BDocx HTML 编辑器会话，返回同次 `sessionVersion/contentHash`、
当前图片实例的 `imageId/fingerprint/blockId/ordinal/alt/width/height/mediaRef/standalone/
alignment/capabilities/resizeBounds/moveDirections/positionContext`；`positionContext` 只给出相邻文本
摘要用于文档流定位，不是图片像素、OCR 或视觉识别结果。工具同时返回受配置图片根约束、通过扩展名、文件 magic
与内容哈希校验的项目图片资源
`assets[{assetId,sourcePath,sourceHash,mediaType,byteSize}]`。工具不接受目录、绝对路径或远程
来源参数，不跟随越界符号链接。

代理随后调用 `propose_edit(operation=image_ops)`：插入带
`anchorBlockId/position/assetId/sourcePath/sourceHash` 与可选 alt/width；删除、缩放、移动和对齐带
`imageId/fingerprint` 及对应参数，并服从动态能力。同一图片单批允许各一个 resize/layout/move，
按固定顺序原子执行；同类重复拒绝，delete 独占。任一基线、锚、动态能力
或来源失效时返回明确错误，不生成 Diff；删除只作用于文档图片节点，不删除项目源文件。
workspace 内不在 imageRoots 的普通图片先用 `import_image_asset` 复制准备，再重新 `list_images`；
不得用 `move_doc` 把源图搬走。确实没有安全来源或锚时用 `edit_blocked` 结束回合。

## §5.3 BDocx 能力运行时声明

当前 `AgentEditableSnapshot.editable_kind=bdocx` 时，模型上下文必须附带 A-SYS-I-P-04 定义的
BDocxCapabilityManifest 投影，至少包含：

- `editable_kind=bdocx`、`content_format=html`、manifestId/version/sha256，以及唯一文档内容操作 `block_ops`。
- 可用 StyleOp 的真实 mark/attrs、块属性和各自 DOCX 往返等级。
- 可用 TableOperation、`list_tables` 动态前置条件及表格往返风险。
- 可用 ImageOperation、`list_images` 动态前置条件、项目来源限制及图片往返边界。
- 人工专属能力和当前 Diff 呈现等级。

`propose_edit` function schema 中 BlockOperation/StyleOp/TableOperation/ImageOperation 的 enum、条件必填字段与字段
类型也必须由同一 manifest 生成。静态 Schema 只描述可表达形状；TableOperation 的当前可用性仍以
list_tables 返回值为准，ImageOperation 仍以 list_images 的当前基线、锚和来源哈希为准。manifest
加载或一致性校验失败时返回
`AG_CAPABILITY_MANIFEST_INVALID`，不得以宽泛 object 继续调用模型。

## §6 测试与验收

- **门禁不变量**（BR-AG-VERIFY-001，强制）：静态可查 start_turn/tool 执行/request_assist 三条
  发起路径均无不经门禁的模型调用入口；无订阅时 chat 返回 gate_denied、assist 静默空候选。
- **产出唯一出口**：含修改建议回合经 `de.generate_diff`，无直接写盘（X-FORBID-006 静态+联调）。
- **已打开文档读取门禁**：打开文档的 read_doc/search_text/list_blocks/propose_edit/ReferencePayload 均命中
  OpenDocSnapshot；active live 序列化失败或非激活 session 基线缺失时阻断，不允许 DiskState 兜底。
- **工具循环**：每个工具请求都重新计算 CapabilityGrant；IntentResult/TaskPlan 变化不直接扩权；未注册/越权工具拒绝记录；ToolResult 后回 Assembling 并重新 Gate；上限生效；写意图工具不直写。
- **事件与恢复**：TurnEvent seq 单调且不可覆盖；Channel 断线可由 after_seq 补流；删除 UI payload 后能从
  事件、DE/WS 事实重建同一终态、工具卡顺序、IntentResult/TaskRun 投影和 ProjectReport。
- **证据关联**：只读成功结果由运行时分配 evidence_id；ProjectReport 仅接受同回合账本中覆盖等级足够的
  finding 引用，伪造/跨回合/目录或搜索冒充全文的引用进入 uncertainties，不提高 readItems 覆盖。
- **提案分组**：一个 ProposalBatch 的不连续或可独立裁决块产生多个 DiffProposed，group_index 连续且
  每个 diff_id 独立裁决；相邻但语义可分的修改不得仅因位置连续强制合并。
- **辅助采纳路径**：request_assist→mount_decoration→apply_edit 走正常脏态（非 diff），与 ED G5 联调。
- 流式三终态、回合历史恢复、与 DE/ED/WS/REF 的当前主链接口联调；项目记忆仅验证用户明确选择的
  data-only 引用，KB/TPL 自动供给不属于 Agent 1.0 验收。
  历史恢复须覆盖 completed/error/cancelled/gate_rejected/draft；只 eager-load 激活会话，其余懒加载。

## §7 债务与盲区

- 工具注册清单、提示词与模型档延实现期运营配置（接口不锁）；权限算法的输入边界已由 CapabilityGrantV2 锁定。
- request_assist 的节流（前端侧 vs 接口侧）实现期定；候选呈现 schema 联合 ED/DE。
- P2 Build/CBT 不属于本接口协议；未来独立 RuntimeProfile 必须重新定义接口，不复用历史 takeover/fallback。
- 外部内容、项目记忆等 P1 能力只有完成各自 DESIGN Scope 后才扩展消费接口；当前不得由 `ReferencePayload` 类型存在推断能力已开放。
- 历史保留策略覆盖 200MB 软上限、软归档与用户删除单个历史会话。

### 预览续行身份契约（§14.67修复）

带初始内容的创建（含单独创建）统一等待原资源计划的真实保存屏障；预览ack只记录检查点，不启动第二AgentTurn。原裁决回合保持等待，接受不等于保存，保存后经原裁决入口重验并一次续行。初始内容卡的sessionId/turnId/anchorMessageId归属原助手消息，不能掉入未归属建议区。

普通提案预览回执只是技术事实：编辑器已把预览写入当前 LogicalState。它不启动、不恢复、不停止 TaskRun，也不等于接受或保存；`preview_checkpoint_required` 只用于技术基线核验。TaskRun 是否继续由调度器按 `partial`/剩余工作/无阻塞裁决决定，用户接受/拒绝/保存只改变卡片与磁盘状态。

历史列表增加只读`internal_continuation`来源投影，取自同workspace/session/turn的运行时turn_started.previewContinuationDiffId；不由前端历史缓存提供，不参与执行授权。旧记录缺失时按普通记录读取，不按正文猜测来源。内部片段沿用旧payload中的原请求快照以支持审计，但恢复UI不把它插入用户发言；实际助手回复仍从后端事件归约恢复，不恢复自动继续资格。

### 运行结束取证与裁决结果回注（2026-10-25）

- 供应商正常stop只表示流已结束，不证明回答语义完整。结束证据记录原停止原因、客户端/网关构建指纹、同口径可见原文长度/摘要及接收计数；元数据不承载授权或额外正文。旧网关缺构建/摘要时明确记为缺失，不伪造验证通过。
- 工具响应携带同一归一化链路的argument_proofs（原调用身份、字节数、摘要），客户端记录并核对后再交既有协议/权限校验。摘要相同不代表JSON合法或调用已授权；不一致先拒绝整批，缺失明确记为null。该证据只能定位网关上游装配与客户端之间是否发生变化，不能仅凭摘要证明模型与上游装配谁有错。
- 纯正文的明显未闭合结构（如孤立表头或未闭合代码围栏）只生成“回答可能未完整”的风险提示，保留正文和正常停止证据；不凭句末标点判失败、不新增强制结尾封套、不自动模型续写或工具重放。用户可通过既有输入明确要求继续；这不是后台恢复承诺。
- DecisionRequest恢复除confirm/cancel外，必须从后端原身份关联的资源计划/执行回执及CreateDocumentBundle/PendingDiff事实注入结构化数据，区分资源执行、内容接受、文件保存和未读回复核。不得再次注入初始正文、把确认等同保存、扩大权限或把单项保存等同整项需求完成。真实partial/blocked判定仍保留。

### 输出容量与失败恢复补充（2026-10-25）

`/invoke/stream`的客户端请求显式携带`max_tokens=8192`，与完整请求预算的输出预留同源；dev网关将正整数原样传递至OpenAI兼容和Anthropic适配器，无字段时保持原调用者兼容，不静默吞掉已传参数。运营配置和模型上限不是执行授权。

归一化`done`可增加`completion_observation`：`requestedMaxTokens`、白名单`usage`及`pendingToolArguments`（index、字节数、SHA256、JSON是否合法；不是可执行工具请求）。usage缺失为null，不假填0；保留原stop_reason及text_proof。length/max_tokens不得生成ToolCalls，客户端记录脱敏观察后仍进入原唯一失败出口；未知会话、权限、工具/保存状态不得由这些数值推导。

失败正文与`payload.failure`分开保存，错误消息不得替代先前正文；旧错误缓存可从同turnId、单调seq、首终态之前的chunk只读恢复，重复或终态后事件不参与。恢复展示不恢复执行资格，不将错误诊断当作后续模型正文。

### Agent 1.0 极简基线协议收敛（AG-BASELINE-CONVERGENCE-01，2026-11-13）

- **单一原生工具协议与零控制封套**：新回合统一采用 `native-business-tool-v1` 原生工具调用；业务工具 Schema 不再强制注入必填 `_binderTurn`，纯文本直接回复无需包裹 `<binder-turn-control>` XML 封套即可识别为合法 `final` 回复（历史或可选携带的 `<binder-turn-control>` / `_binderTurn` 仍做静默提取兼容，不污染可见正文、不触发 `AG_MODEL_CONTROL_MISSING` 死循环纠错）。
- **工具集正交单一化**：新回合模型可见工具清单下线独立的 `write_content`，统一收敛至 `propose_edit`（后端保留 `write_content` 参数结构向 `propose_edit(block_ops)` 的内部归一兼容）；富文档（`.docx` / `.md` / `.html`）移除 `replace_block` 遗留分支。
- **单 Turn 内置预览同步握手（In-Loop Preview Handshake）**：模型调用 `propose_edit` 产出 Diff 卡后，遵循 `BR-CORE-STATE-001` 立即修改前端 `LogicalState` 并由 `ag_ack_preview` 回传最新 `sessionVersion`、`contentHash` 与 `createdBlockIds`；后端在工具循环内原地刷新 `read_ctx` 并将最新基线与新建块 ID 作为 `propose_edit` ToolResult 返回模型，支持在同一 `AgentTurn` 内无缝连续发起下一批 `propose_edit`，下线前端伪造用户消息开启新 Turn 的跨回合轮询续跑。

### Wave 2+ 与信息流 P0–P2 接口增量（2026-11-23）

- **运行中轻量纠偏（`ag_steer_turn`）**：新增 Tauri IPC 命令 `ag_steer_turn(sessionId, turnId, note) -> bool`，向运行中 `ActiveAgentTurn` 的 `SteerInbox` 入队补充要求，并在 `close_round` 尾部作为 `[USER STEER UPDATE]` 追加，不强杀当前回合、不破坏 Append-Only Prefix KV-Cache。
- **网关 `usage` 与 `Retry-After` 归一化**：`/invoke/stream` 在 `event: tool_calls` 与 `event: done` 透传真实 `usage`（含 `promptTokens`/`cacheReadTokens`/`cacheWriteTokens`）；`ent/gateway.rs` 与 `providers.mjs` 均支持数字秒与 RFC 7231 `IMF-fixdate` 格式 `Retry-After` 解析（封顶 30s），经 `provider_retry_after_observed` 驱动可取消指数退避。
- **进度相位与异常防泄露**：`AgTurnEvent::StepProgress` 统一承接 `模型思考中…`、`正在执行中…`、`正在组织工具参数…`、`正在整理较早对话…` 与 `网络繁忙，N 秒后自动重试…`；思考相位只发提示、思考正文不进入事件流，首个可见正文分片到达后回落为 `正在执行中…`；`ModelOutputDecoder` 对畸形 `<binder-turn-control...` 开标签静默剥离，且 `finish_optional` 不再因残缺前缀误拒原生工具批次。

## §9 受控网络研究工具与网关代理契约（BR-AG-DATA-015）

- **`web_search`**（`ReadOnly`，并发安全，`timeout_ms = 15_000`，`ui_view_kind = web`）：
  - 入参：`{ query: string (1..400), max_results?: integer (1..8, default 5), recency_days?: integer (1..365) }`。
  - 代理端点：`POST {gateway_base}/v1/web/search`，携带 `token`（`SessionToken`）与查询参数，复走服务端 `checkGate`；严禁附带本地文档、选区、文件树或会话历史。
  - 回执：`{ source: "web_research", data_only: true, query, provider, fetched_at, results: [{ title, domain, url, snippet }] }`。
- **`web_fetch`**（`ReadOnly`，并发安全，`timeout_ms = 20_000`，`ui_view_kind = web`）：
  - 入参：`{ url: string, max_chars?: integer (500..10000, default 6000) }`。
  - 双重安全门：客户端 `WebResearchUrlGuard`（单调不可逆 `MonotonicGuard`）+ 网关 DNS 解析后二次 SSRF 校验；拒绝非 `http/https`、嵌入凭据、localhost/私有网段/回环/链路本地/内网域名与跨源重定向；匿名 GET、响应体 ≤ 2 MiB、输出经结构化 JSON 裁剪。
  - 代理端点：`POST {gateway_base}/v1/web/fetch`，复走服务端 `checkGate`。
  - 回执：`{ source: "web_research", data_only: true, url, final_url, domain, title, fetched_at, status_code, content, truncated }`。
- **常见错误码**：`AG_WEB_URL_BLOCKED`（协议/凭据/SSRF/内网拦截）、`AG_WEB_REDIRECT_BLOCKED`（跨源重定向拦截）、`AG_WEB_FETCH_FAILED` / `AG_WEB_SEARCH_FAILED`（网关或上游失败，如实回注模型）。

## §10 受控格式转换提案契约（BR-AG-DATA-016）

- **`propose_format_convert`**（`TaskControl`，非并发安全，`timeout_ms = 20_000`，`ui_view_kind = workspace_plan`）：
  - 入参：`{ source_path: string, target_path: string }`；仅允许 `.txt -> .md` 或 `.md -> .txt`，且 `source_path != target_path`，均受工作区边界校验（`X-FORBID-004`）。
  - 执行：经 `AgentReadContext::snapshot(source_path)` 冻结来源（优先 `LogicalState`），执行纯文本/Markdown 确定性转换并生成保真/有损说明，复用 `route_plan_workspace_operation` 创建 `CreateDocumentBundle` 与 `DecisionRequest`，回合停在 `AwaitingDecision`；确认前不创建目标文件、不改写来源。

## §11 全量模型可见工具清单与契约基线（27 工具）

当前活跃 `AgentTurn`（`agent-edit-1.0`）共注册并暴露 **27** 个模型可见工具（`tool_registry::TOOLS`），全部服从 `CapabilityGrantV2` 授权、`timeout_ms` 独立超时与写屏障分段并发（仅连续 `ReadOnly` 段并发）：

| 分类 | 工具名 | 权限 | 并发 | `timeout_ms` | `ui_view_kind` | 核心契约摘要 |
|---|---|---|---|---:|---|---|
| 文档定位与读取 | `list_docs` / `workspace_glob` / `search_text` / `read_doc` / `list_blocks` | `ReadOnly` | 是 | 15,000–30,000 | `search` / `read` | 工作区只读检索与分页；`search_text` 支持 `path_prefix`/`extensions`/`match_mode`/`context_blocks` |
| 富文档结构读取 | `list_tables` / `list_images` | `ReadOnly` | 是 | 15,000 | `table` / `asset` | 仅针对活动 BDocx 会话读取表格/图片结构与动态能力 |
| 审稿与历史 | `compare_docs` / `read_doc_history` | `ReadOnly` | 是 | 15,000 | `read` | 块级 LCS 差异对比；只读 `DocumentTimeline` 列表与版本预览 |
| 本地资产 | `kb_search` / `list_templates` / `load_template` | `ReadOnly` | 是 | 10,000–15,000 | `search` / `read` | 按需检索本地知识库与写作模板，严格当前工作区隔离 |
| 电子表格 | `read_spreadsheet_overview` / `read_spreadsheet_range` | `ReadOnly` | 是 | 20,000 | `table` | 只读 `.xlsx`/`.xls` 工作表概览与分页范围（`BR-AG-DATA-014`） |
| 多模态视觉 | `read_image` | `ReadOnly` | 是 | 15,000 | `asset` | 读取工作区 PNG/JPEG/WebP（≤ 4 MiB），按模型视觉能力门控，纯文本模型诚实降级 |
| 受控网络研究 | `web_search` / `web_fetch` | `ReadOnly` | 是 | 15,000–20,000 | `web` | 经云网关代理检索/抓取公开网页，双重 SSRF 与跨源重定向阻断（`BR-AG-DATA-015`） |
| 计算与统计 | `compute_math` / `compute_stats` | `ReadOnly` | 是 | 5,000 | `generic` / `table` | 零 Shell 确定性表达式求值（含 `pct_change`/`cagr`）与数组/`.xlsx` 描述统计 |
| 交付核验 | `present_deliverables` | `ReadOnly` | 是 | 5,000 | `read` | 逐项核对声明的工作区交付物真实存在性、体积与 `active_editor`/`disk`/`missing` 状态 |
| 受控内容/资源写入 | `propose_edit` / `edit_blocked` / `import_image_asset` | `WriteIntent` / 终态 / 资源 | 否 | 15,000–30,000 | `edit_diff` / `asset` | `propose_edit` 统一承接块/样式/表/图建议卡（`X-FORBID-006`）；不直接写盘 |
| 任务级前置裁决 | `propose_decision` / `ask_user_question` / `plan_workspace_operation` / `propose_format_convert` | `TaskControl` | 否 | 15,000–20,000 | `decision` / `workspace_plan` | 统一经 `DecisionRequest` 停泊于 `AwaitingDecision`；确认前零磁盘副作用 |

## §12 视觉感知与工作台具身协同工具契约（BR-AG-DATA-017 · G2 规划）

承接 REQ-AG-019 / REQ-AG-020 与 `SYS-UI-BRIDGE`（A-SYS-I-P-02 §5.2）：规划新增 5 个经反向 UI 桥接执行的模型可见工具（实现后并入 `tool_registry::TOOLS` 与 L1 稳定工具清单）：

| 工具名 | 授权档位 | 并发 | `timeout_ms` | `ui_view_kind` | 入参 / 回执核心契约 |
|---|---|---|---|---:|---|
| `ui_get_snapshot` | `read_ui`（只读） | 是 | 5,000 | `read` | 入参 `{ include_expanded_folders?: boolean }`；回执 `UiSnapshotV1`（L1 工作台状态快照） |
| `ui_audit_layout` | `read_ui`（只读） | 是 | 6,000 | `read` | 入参 `{ rel_path?: string, page_range?: [number, number] }`；回执 `LayoutAuditReportV1`（L2 客观布局与样式体检） |
| `ui_capture_visual` | `capture_visual`（只读+Vision 门控） | 否 | 8,000 | `asset` | 入参 `{ target_kind: "page"\|"slide"\|"selection"\|"diff_preview"\|"workbench", page_index?: number, rel_path?: string }`；受 `supports_vision` 门控并复用 `vision_tools` `[IMAGE ATTACHMENT — DATA ONLY]` 管道（≤ 4 MiB），纯文本模型诚实降级返回 `visual_attached: false` 与 L2 建议 |
| `ui_exec_command` | `exec_view_cmd`（纯视图命令） | 否 | 5,000 | `generic` | 入参 `{ command_id: string, params?: object, toast_hint?: string }`；`command_id` 必须命中 `UiCommandRegistry` 白名单（A-SYS-C-T-02 §5.1），受用户交互锁保护，严禁写盘或绕过 `Diff Edit`/`WorkspaceOperation` |
| `ui_highlight_target` | `guide_ui`（导览） | 否 | 5,000 | `generic` | 入参 `{ target_id: string, label?: string, open_modal?: "model_config"\|"export"\|"print"\|"page_setup"\|"timeline" }`；高亮 `data-ui-target` 锚点或仅打开指定受控弹窗，绝不代点确认 |

<!-- RULE
rule_id: BR-AG-DATA-017
主链路: AG-VISUAL-WORKBENCH
域: DATA
-->
视觉感知与工作台协同工具 Schema 契约：`ui_get_snapshot`、`ui_audit_layout`、`ui_capture_visual`、`ui_exec_command`、`ui_highlight_target` 经 `SYS-UI-BRIDGE` 反向请求-回执通道执行，载荷对齐 `BR-SYS-DATA-009`；`ui_capture_visual` 复用既有视觉附件管道与 4 MiB 上限，纯文本模型诚实降级；`ui_exec_command` 与 `ui_highlight_target` 严格限定纯视图/导航/导览与只打开不提交的受控弹窗。

<!-- REQ_MAP
req_id: REQ-AG-019
target_type: RULE
target_id: BR-AG-DATA-017
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-020
target_type: RULE
target_id: BR-AG-DATA-017
status: mapped
-->

## §13 统一应用动作引擎元工具与按需发现协议（BR-AG-DATA-018）

承接 REQ-AG-021 / REQ-CORE-016 / REQ-CORE-022 与 `SYS-ACTION-BUS`（A-SYS-I-P-02 §5.3）：

1. **L1 常驻核心原语集（`defer_loading: false`，目标 ~14–16 个，全回合字节级稳定）**：
   - 读写检索（5）：`list_docs`、`workspace_glob`、`search_text`、`read_doc`、`list_blocks`
   - 核心写与控制（4）：`propose_edit`、`plan_workspace_operation`、`ask_user_question`、`edit_blocked`
   - 视觉与具身感知（3）：`ui_get_snapshot`、`ui_audit_layout`、`ui_capture_visual`
   - 富文档高频结构读取（2，按需保留）：`list_tables`、`list_images`
   - **元能力原语（2）**：`discover_actions`、`invoke_action`
   - *(过渡期兼容：已迁入 `Deferred` 的旧工具名仍由后端兼容路由识别，防止旧会话历史回放或模型惯性调用异常，但不再占用 L1 常驻 `tools[]` Token 预算。)*
2. **`discover_actions` 元工具契约（`S0_PureRead`、可并发、无状态、超时 5,000ms）**：
   - 入参：`{ query: string, domain?: "document"|"workspace"|"history"|"export"|"view"|"visual"|"asset"|"system", include_guide_only?: boolean, limit?: number }`（`limit` 默认 5、硬上限 8）。
   - 检索：100% 本地确定性中英文分词 + ID/关键词/摘要加权打分（< 5ms，零云端依赖）。
   - 回执：`{ matches: ActionCatalogEntry[], total_registered: number, hint: string }`，每项包含 `action_id`、`domain`、`summary`、`effect_tier`、`reversible`、`runtime`、`mounted`、`policy_hint`、`params_schema`、`example_args`、`ui_anchor`。
3. **`invoke_action` 元工具契约（按目标动作 `SideEffectTier` 动态裁决、超时 20,000ms）**：
   - 入参：`{ action_id: string, params?: object, toast_hint?: string }`。
   - 执行与自纠错回执：
     - 未注册：`ACTION_NOT_FOUND`（提示先调 `discover_actions`）；
     - 缺参/类型错误：`ACTION_INVALID_PARAMS`（返回字段级 `missing_fields` / `type_mismatches` 与 `expected_schema` 供模型单轮自纠错）；
     - 未挂载 UI 动作：`ACTION_UI_NOT_MOUNTED`（后端即时拒绝，不等待前端超时）；
     - 策略路由结果：按 `ActionInvokeResult` 返回 `executed` / `diff_proposed` / `decision_parked` / `guide_only` / `denied`，并追加 `TurnEvent`。

<!-- RULE
rule_id: BR-AG-DATA-018
主链路: AG-ACTION-ENGINE
域: DATA
-->
统一应用动作引擎元工具协议：L1 常驻工具集收敛为核心原语加 `discover_actions` 与 `invoke_action` 以保护 KV-Cache 与 Prompt 预算；`discover_actions` 在本地确定性检索 `ActionRegistry` 并如实返回 Top-K（默认 5、上限 8）完整 `params_schema`、`mounted` 状态与 `ui_anchor`；`invoke_action` 在执行前强制校验 `action_id` 存在性、`params_schema` 字段合法性与前端挂载态，非法入参返回字段级自纠错诊断且零副作用。

<!-- REQ_MAP
req_id: REQ-AG-021
target_type: RULE
target_id: BR-AG-DATA-018
status: mapped
-->

## §14 独立 HTML 通用文档引擎（HTML-UDE）按需三原语协议（承接 REQ-AG-022）

与 DOCX 2.0 三原语（`docx_op_catalog` / `docx_inspect` / `docx_edit`）同构，仅当当前回合授权目标集合（`ExplicitEditTargetSet`）包含 `.html` / `.htm` 时按需挂载（非 HTML 回合零常驻开销，遵循 `BR-AG-DATA-018` 预算纪律与 [A-SYS-I-P-07](../SYS/html/A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md)）：

1. **`html_op_catalog`（`S0_PureRead` 本地确定性目录）**：
   - 入参：`{ domain?: "all" | "dom" | "prose" | "style" | "data" | "script" }`。
   - 回执：返回对应域的 `HtmlUdeOp` 精确参数规格、最小示例与防错约束。
2. **`html_inspect`（`S0_PureRead` 零漂移检视与运行态探针）**：
   - 入参：`{ relPath: string, mode?: "overview" | "outline" | "query" | "read_node" | "runtime_check", selector?: string, sid?: number, options?: object }`。
   - 行为：经 `SYS-DOC-BRIDGE` 直读活跃画布或无头 `HtmlSession`，自动将大体积 Base64 与大 JSON 折叠为 `binder-vault://` 句柄；`runtime_check` 在隔离沙箱执行探针检查并返回脚本异常、断言结果与溢出诊断，同步返回 `docRevision` 与 `contentHash`。
3. **`html_edit`（`S2_ContentProposal` 复合原子事务暂存/试算）**：
   - 入参：`{ relPath: string, operations: HtmlUdeOp[], expectedRevision?: integer, expectedContentHash?: string, dryRun?: boolean }`。
   - 行为：校验目标授权与双层乐观锁后在 `HTML-UDE` 原子编译补丁；`dryRun=false` 时更新 `LogicalState` 并持久化 `ProposalBatch` 交 `DE` 裁决（严禁直接写盘）；暂存后衔接 `SM-AG-05`（`BR-AG-STATE-006`）运行态探针与按需视觉自检，检出脚本错误或断言失败时在轮次上限内触发自愈修正。

<!-- REQ_MAP
req_id: REQ-AG-022
target_type: CHAIN
target_id: AG-TOOL
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-022
target_type: RULE
target_id: BR-AG-DATA-018
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-022
target_type: RULE
target_id: BR-AG-STATE-006
status: mapped
-->

## §15 DOCX 2.0 通用文档引擎（DOCX-UDE）L1 常驻三原语协议

为实现 DOCX 2.0 单轨编辑、恢复跨格式 L1 KV-Cache 字节不变性并消除未打开 `.docx` 的工具发现盲区，DOCX-UDE 三原语常驻 L1 工具清单（`defer_loading: false`），通过 `SYS-DOC-BRIDGE` 直连前端 `DocxUniversalState`（支持活跃画布与无头 `v2SessionStore` 同构执行）：

1. **`docx_op_catalog`（`S0_PureRead` 同源能力自声明目录）**：
   - 真源：`src/docxUde/ude_op_catalog.json`（编译期嵌入 Rust + 前端运行期经 `sys_sync_ude_op_catalog` 热同步）。
   - 入参：`{ domain?: string, query?: string }`（`domain` 动态校验实时目录，不再硬编码枚举，支持插件扩展域；`query` 支持中英文语义检索视觉对象、图形谱表、公式图表与版式算子）。
2. **`docx_inspect`（`S0_PureRead` 零漂移结构/样式/排版检视）**：
   - 入参：`{ relPath: string, mode?: "overview" | "blocks" | "query_blocks" | "query_spans" | "query_table_cells" | "lint", ... }`（兼容 `path` 别名）。
   - 行为：自动接入 `EvidenceLedger` 与 `is_current_doc_read_tool` 已读确认；对活跃编辑器自动桥接 `PaginationExtension` 实时分页几何指标至 `LayoutGeometryFeedback` 与 15 规则 Linter（Rule 15）；原生只读 `.docx` 自动在内存中派生无头 `*.draft.docx`（不修改源文件）。
3. **`docx_edit`（`S2_ContentProposal` 复合原子事务暂存/试算）**：
   - 入参：`{ relPath: string, operations: UdeOperation[], expectedRevision?: integer, expectedContentHash?: string, dryRun?: boolean }`。
   - 行为：`dryRun=true` 结算为 `Completed + NotApplicable`（零副作用，不报 `Unknown`）；`dryRun=false` 在 `ude_stage` 阶段预分配确定性 `blockId`/`tableId`/`binderImageId` 并持久化为 `kind="ude_batch"` 的 `PendingDiff`（DB 落盘失败必须显式报错 `DE_PERSIST_FAILED`，不得吞错）；尚未接入 OOXML 落盘的纯内存非内容域（`theme:`/`numbering:`/`bookmark:`/`revision:`/`asset:`）在桥层诚实拦截并返回 `UDE_DOMAIN_PERSISTENCE_UNSUPPORTED`；事务落库保证 `v2SessionStore.docRevision` 严格原子 `+1`。

## §16 通用多模态附件 IPC、能力探针与受控工具接口协议（承接 REQ-REF-010 / REQ-AG-023）

承接 `BR-SYS-DATA-011`、`BR-REF-DATA-005`、`BR-AG-DATA-019` 与 `BR-AG-DATA-020`，定义端到端接口契约（不新增 `workspace.db` 业务表，不暴露本地绝对缓存路径）：

### 16.1 Tauri IPC 命令契约

| 命令名 | 入参 | 出参 / 行为 | 错误与边界 |
|---|---|---|---|
| `ag_stage_attachment` | `{ workspaceId, sessionId, displayName, mimeHint?, bytesBase64 \| workspaceRelPath }` | 外部来源校验魔数（PNG/JPEG/WebP/可读文本）、图片按需缩放至长边 ≤ 2048px 且 ≤ 4 MiB，写入私有暂存仓 `app_cache/ag-attachments/{workspaceId}/{sessionId}/{attachmentId}.{ext}` 并生成轻量缩略图；工作区来源校验路径在 `Workspace` 内并返回 `source="workspace"` 句柄；返回 `StagedAttachmentRef` | `AG_ATTACHMENT_UNSUPPORTED` / `AG_ATTACHMENT_TOO_LARGE` / `WS_PATH_OUT_OF_BOUNDS`；绝不写入 `Workspace` |
| `ag_unstage_attachment` | `{ workspaceId, sessionId, attachmentId }` | 仅删除对应 `source="staged"` 的未引用暂存文件；幂等返回 `{ removed: bool }` | 绝不删除 `Workspace` 内文件 |
| `ag_probe_model_capabilities` | `{ provider, model, baseUrl?, forceRefresh? }` | 经 `AiGateway` 发起 1×1 像素最小 PNG 视觉探针（`max_tokens: 1`），返回 `ModelCapabilityResolution`（`supported` \| `unsupported` \| `unknown`）并按 `(provider, model, baseUrl)` 缓存（TTL 7 天） | 仅明确多模态拒绝 400 写入 `unsupported`；网络/限流/鉴权失败保持 `unknown` |
| `ag_start_turn`（扩展） | 既有参数 + 可选 `attachments?: StagedAttachmentRef[]` | 按 `ModalitySupport` 校验并装配首轮多模态 `user.content`（含 `[ATTACHMENT {attachmentId} — DATA ONLY]`）；上游明确拒收多模态时返回 `GatewayErrorKind::UnsupportedModality` 并触发运行时自学习纠偏 | `vision === unsupported` 且含图片附件时前置返回 `AG_MODALITY_UNSUPPORTED`（附可切换视觉模型提示） |

### 16.2 模型可见工具扩展契约（按 `attachmentId` 操作）

1. **`read_image`（`S0_PureRead` 扩展）**：
   - 入参兼容 `{ path?: string, attachmentId?: string }`（二选一）；当早期回合图片像素已被 `compaction` 卸载时，模型可凭 `attachmentId` 重新按需加载视觉内容，仍遵守 `DATA ONLY` 隔离。
2. **`import_image_asset` / `insert_image`（`S2_ContentProposal` 扩展）**：
   - 除既有 `sourcePath`（工作区相对路径）外，新增可选 `attachmentId`；后端校验句柄归属当前 `workspaceId` / `sessionId` 后受控物化为文档编辑媒体资源，生成 `ImageOperation` 与 `DiffCard` 预览；用户拒绝 `DiffCard` 时工作区零残留。
3. **`plan_workspace_operation`（`S3_DestructiveOrExternal` 扩展）**：
   - `operations[]` 新增 `kind: "import_attachment"`，入参 `{ kind: "import_attachment", attachmentId: string, targetPath: string, overwrite?: boolean }`；经工作区边界校验、冲突检查与 `DecisionRequest` 确认后原子写入 `targetPath` 并记入 `WorkspaceTimeline`（支持撤回恢复）。

### 16.3 网关错误归一契约

* `cloud/dev-gateway/providers.mjs` 与 `src-tauri/src/ent/gateway.rs` 新增 `GatewayErrorKind::UnsupportedModality`（错误码 `AG_GW_UNSUPPORTED_MODALITY`），专门识别上游返回的不支持 `image_url`/multimodal 的 400 错误，驱动前端 L4 自学习缓存更新与一键切换引导。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-04 | v1.64 | 回合用量展示：`Done` 新增可选 `usage { inputTokens, outputTokens }`（本回合所有模型调用合计，仅展示）；前端页脚紧凑显示 ↑输入 ↓输出。 |
| 2026-12-04 | v1.63 | 思考提示：reasoning 相位 `StepProgress` label 改为「模型思考中…」，首个可见正文分片到达后回落「正在执行中…」；思考正文仍不进入事件流与前端展示。 |
| 2026-12-03 | v1.62 | 运行态进度文案调整：`StepProgress` 的「reasoning」相位 label 由「正在深度思考…」改为「正在执行中…」；其余相位文案与事件结构不变。 |
| 2026-12-03 | v1.61 | 通用多模态附件 G2：新增 §16（`ag_stage_attachment`/`ag_unstage_attachment`/`ag_probe_model_capabilities`、`ag_start_turn.attachments`、`GatewayErrorKind::UnsupportedModality` 及 `read_image`/`insert_image`/`plan_workspace_operation` 按 `attachmentId` 扩展协议）。 |
| 2026-12-03 | v1.60 | DOCX-UDE 架构收口：新增 §15 DOCX 2.0 UDE L1 常驻三原语协议（恢复跨格式 L1 KV-Cache 字节不变性、登记同源能力目录/实时分页几何反馈/原子修订号与未落盘域诚实边界）。 |
| 2026-12-02 | v1.59 | HTML-UDE G2：新增 §14 独立 HTML 原生代理三原语协议（`html_op_catalog`/`html_inspect`/`html_edit`），完成 `REQ-AG-022` 到 `AG-TOOL`、`BR-AG-DATA-018`、`BR-AG-STATE-006` 的映射。 |
| 2026-11-28 | v1.58 | AGENT-ACTION-ENGINE-V2 G2：新增 §13 统一应用动作引擎元工具与按需发现协议（L1 常驻原语收敛、`discover_actions`/`invoke_action` 契约）、规则 `BR-AG-DATA-018` 与 `REQ-AG-021` 映射。 |
| 2026-11-27 | v1.57 | AGENT-VISUAL-WORKBENCH G2：新增 §12 视觉感知与工作台具身协同 5 工具契约（`ui_get_snapshot`/`ui_audit_layout`/`ui_capture_visual`/`ui_exec_command`/`ui_highlight_target`）、规则 `BR-AG-DATA-017` 与 `REQ-AG-019/020` 映射。 |
| 2026-11-23 | v1.56 | DOC-SYNC：新增 §11 全量 27 个模型可见工具契约总表，清理 §2.2 旧 `write_content` 独立表述。 |
| 2026-11-23 | v1.55 | Phase 2 受控格式转换提案（BR-AG-DATA-016）：新增 §10 `propose_format_convert` 工具与 CreateDocumentBundle 复用契约。 |
| 2026-11-23 | v1.54 | Phase 2 受控网络研究（BR-AG-DATA-015）：新增 §9 `web_search` / `web_fetch` 工具与 `/v1/web/search`、`/v1/web/fetch` 网关代理契约及 SSRF/跨源重定向错误码。 |
| 2026-11-23 | v1.54 | AG-V2-WAVE2-UI-SYNC-01：登记 `ag_steer_turn` 运行中纠偏、`Retry-After`（数字秒 + HTTP-Date 30s 封顶）与 `cacheReadTokens/cacheWriteTokens` 透传、`StepProgress` 压缩/重试进度相位、畸形 `<binder-turn-control` 防泄露剥离，并清理 §440 旧 `_binderTurn` 必填矛盾描述。 |
| 2026-11-13 | v1.53 | AG-BASELINE-CONVERGENCE-01：确立 Agent 1.0 极简基线协议——免除新回合 `_binderTurn` 必填与 `<binder-turn-control>` XML 封套强制校验、`write_content` 并入 `propose_edit`、建立单 Turn 内置预览同步握手与 `read_ctx` 原地刷新契约。 |
| 2026-10-31 | v1.52 | PI-AG-LIMIT-REMOVE-14：删除模型轮次/只读/写入/纠错/收尾额度与 budget_exhausted；仅保留上下文、原子块操作与副作用边界。 |
| 2026-10-31 | v1.51 | PI-AG-CONTROL-10：控制冲突诊断增脱敏 expected/actual（枚举/数量；文本省略）与修正建议，仍不回显用户目标、路径、正文或澄清问题。 |
| 2026-10-31 | v1.50 | PI-AG-BUDGET-08：CapabilityGrantV2.budgets 拆为只读/写入四项；模型可见额度只保留预算行，grant budgets 不进入模型上下文；默认只读 100 / 写入 5，TaskControl 不计写入，旧在途保持 6/6。 |
| 2026-10-25 | v1.49 | 显式max_tokens、容量/未完成参数观察及失败正文与诊断分别持久恢复；截断不执行半截批次。 |
| 2026-10-25 | v1.48 | 结束原因/运行版本/正文摘要取证、结构风险提示与同身份裁决效果回注；不新增自动执行或权限。 |
| 2026-10-24 | v1.47 | 空HTML冻结初始内容、字段级参数纠正、失败文本控制与本机分片审计完整性契约；不增加执行权。 |
| 2026-10-24 | v1.46 | 预览续行原请求/模型/快照契约、单独创建保存屏障及运行时来源派生的内部片段历史投影；无虚构用户发言和新执行权。 |
| 2026-10-24 | v1.45 | AG-WORKFLOW-COMPLETION-01：单控制工具批、Provider同源回注/预算、保存依赖、整组补偿与失败说明/唯一终态契约。 |
| 2026-10-23 | v1.44 | 响应主控制固定、描述字段兼容与实质冲突区分；固定原因/位置诊断及累计纠错提示，不放宽授权。 |
| 2026-10-23 | v1.43 | 动作交接阶段结果、回合冻结额度、工具冻结收尾及只读显式新回合续办契约；不提升业务完成或写入权限。 |
| 2026-10-23 | v1.42 | AG-HISTORY-BUDGET-01：历史wire不变，按身份保留连续对话单元、有标记原文摘录和脱敏装配证据；不改变授权。 |
| 2026-10-23 | v1.41 | AG-BOUNDED-READING-01：正文/编辑结构视图分离、容量与版本绑定分页、目录自适应及保守页证据；编辑和保存边界不变。 |
| 2026-09-22 | v1.40 | P06：请求身份清理、单次在途提交、原会话回执及工作区变化拒绝继续；保留恢复边界。 |
| 2026-09-21 | v1.39 | P05：模型读取的单正文、选块完整性、目录分页和版本绑定；区分 IPC 与工具契约。 |
| 2026-09-20 | v1.38 | P03：登记按需宿主 Channel/回传 command、一次消费与身份/版本/取消/超时边界；实现验收见计划 §14.12。 |
| 2026-09-15 | v1.37 | P00：分离 v1 现行路径与 v2 按需准入设计；明确上下文取得、DecisionRequest/预览回执身份及开发验证入口边界，不改变生产授权与保存语义。 |
| 2026-09-03 | v1.36 | AG-ADAPTIVE-RUNTIME-DESIGN-01：AgTurnEvent 改为带 seq 的 append-only 安全投影并新增 Intent/Route 事件；内部契约升级为 IntentResult/CapabilityGrant/PromptPackage V2、TurnEvent/EvidenceLedger 与任务投影；移除 report_project 和模型可见 WS 执行工具；ProposalBatch 支持多 DiffProjection。 |
| 2026-08-30 | v1.26 | AG-CONFORMANCE-CODE-S4A：`ag_start_turn` 新增版本化 AgentContextFacts；新增只读 `report_project` 完成工具与同轮读取证据失败关闭协议。 |
| 2026-08-31 | v1.35 | AG-DOC-CONSOLIDATION-01：事件协议收敛到当前十个 AgTurnEvent 分支；澄清复用原 turn_id 并回到 Assembling；CapabilityGrant 仅携带当轮精确允许集，每次 provider continuation 必须重新门禁；数值上限仅由运行时 manifest/schema/guard 作真源。 |
| 2026-06-12 | v1.0 | 初版（实现前置件，AI 调用面）：AG 接口协议——chat 回合 4（start/cancel/stream/list，门禁不变量内建）、工具回注 1（tool_result 校验回注）、内联辅助 1（request_assist 静默失败、采纳经 ed.apply_edit）、上下文组装对接索引（WS/REF/AST/KB）；门禁前置 X-SEQ-001 固化为接口不变量、产出唯一经 de.generate_diff；零新增注册项；债务（工具清单/节流/接管接口/供给接口延后） |
| 2026-06-24 | v1.1 | 新增 §2.1 流式回传契约（AgTurnEvent · PI-AG-10C 冻结点）：AgTurnEvent 六分支（Chunk/ToolRequest/ToolResult/DiffProposed/Done/Error）、ag_start_turn 命令签名（Channel<AgTurnEvent> 传输，承 SY-02 选型）、三终态映射（BR-SYS-STATE-002）、前端消费映射（agStore/deStore）、关联命令形状与冻结约定；§2 表格 start_turn/turn_stream 行改为 Channel<AgTurnEvent> 模型并指向 §2.1。前后端双轨同步真源，零新增注册类治理块 |
| 2026-06-26 | v1.2 | 命名落地修正：AG 回合流式事件定名 **AgTurnEvent**（避开 src-tauri/src/ipc/mod.rs 既有 SYS `StreamEvent` 重名），§2.1 补「与 SYS StreamEvent 分层不同·非重复」说明（通用 dispatch 传输契约 vs AG 领域 per-call Channel）；PI-AG-10C 落地同步 |
| 2026-07-03 | v1.3 | 批B 契约扩展（A-ED-X-L-02 PI-ED-10/11 文档先行，ED 窗口执笔·追加型最小修订）：新增 §4.1 文档块读取接口——补登记既有 ag.list_blocks + 样式投影扩展（marks/blockAttrs，schema 单一来源 A-ED-M-T-01 §5.1）；写侧 StyleOp 经 ed.apply_edit、落盘分流按裁定 D-3；锚有效期=编辑会话内（BR-ED-DATA-004） |
| 2026-07-04 | v1.4 | 术语统一清扫（承 2026-07-04 人类三轮裁决）：正文禁用别名替换——内联辅助→局部修改、自动补全→辅助续写、对话编辑→Diff Edit、Chat↔Build 接管→构建移交/回落、chat/chat-agent 回合→代理回合；文件名与变更记录历史行不改写 |
| 2026-07-08 | v1.5 | 同步当前 `ag_start_turn` 真实命令签名；补 `block_refs` 的 SelectionRef 字段 `{rel_path, block_id, start, end, text}`，明确 start/end 为 CharAnchor 块内纯文本偏移，缺省时降级为块级选中文本引用且不得丢弃 text |
| 2026-07-08 | v1.6 | `ag_start_turn` 新增 `references: Vec<ReferencePayload>` 主通道，覆盖 doc/selection/session/memory/knowledge/template/url/long_text；旧 `mentions/block_refs` 保留兼容但不得与 `references` 重复注入同一引用 |
| 2026-07-08 | v1.7 | 修正代理编辑 diff 契约：active_doc_content 优先实时编辑器内容；propose_edit 明确 block_id 与 block_index，不允许数字块号误填 block_id；当前编辑器草稿路径接受经 `de.accept_draft_diff` 确认，保存仍走 ED/WS save |
| 2026-07-09 | v1.8 | 补齐代理编辑协议门：`propose_edit` 支持 `style_ops`，样式修改经 DE 裁决进入 ED 草稿；编辑意图未产生 `DiffProposed` 时返回 `AG_EDIT_TOOL_REQUIRED`；`ag.list_blocks` 对 BDocx 走 DOC→HTML 分块，原生 docx 明确拒绝 |
| 2026-07-09 | v1.9 | 收紧 AgentEdit 基础锚链：当前编辑器实时快照只可服务当前目标文档；当前打开文档缺快照或锚失效时不得投正常 pending DiffProposed，前端以 error 卡阻止进入 ED 草稿链 |
| 2026-07-09 | v1.10 | 收紧 `propose_edit.operation` 协议：已有文档默认必须走 `replace_block` 精准块编辑；`replace_document` 仅用于用户明确整篇重写；已有文档裸 `content` 拒绝为 `AG_PRECISE_TARGET_REQUIRED`，避免 BDocx 局部编辑误投影为整篇替换 |
| 2026-07-09 | v1.11 | 补齐 AgentEdit 唯一读写投影契约：`AgentEditableSnapshot` 统一当前文档、read_doc/search_text/list_blocks/propose_edit/ReferencePayload.doc 的 BDocx 读取；`propose_edit` 先回 `DiffProjection` 后发 `DiffProposed`，前端禁止从 tool_request 重建 before/after；既有 BDocx 修改未进当前编辑器草稿时禁止后台 raw apply |
| 2026-07-16 | v1.12 | 细化 `ag.request_assist`：请求显式携 request_id、DocRef、blockId、字符锚与 base_text；辅助续写返回 3 candidates，局部修改返回 candidate；新请求覆盖旧请求，旧 request_id 返回后丢弃；结果返回和采纳前均校验锚有效 |
| 2026-07-16 | v1.13 | 补齐 AG 结构工具协议：`move_doc`/`create_folder` 作为 StructureWrite 工具经 WS 边界直接执行并回注；内容修改仍走 `propose_edit`；删除工具等待确认回路，未注册给模型 |
| 2026-07-16 | v1.14 | 续修 `ag.request_assist`/`ag.finish_assist`：严格 3 候选、触发前后文指纹、默认 450ms 前端防抖，以及采纳/忽略/锚失效终态回写 |
| 2026-07-17 | v1.15 | 加固 `ag.request_assist` 失败诊断：返回内部 `failure_reason`，autocomplete 解析兼容常见模型格式偏差但仍以 3 candidates 为展示硬门 |
| 2026-07-17 | v1.16 | 收敛前端诊断传递契约：failure_reason 必须经 requestAssist、assistStore、overlay 诊断点保留，invoke 异常映射为 invoke_error |
| 2026-07-17 | v1.17 | 补齐 AG 历史恢复接口：`ag_start_turn` 增 `session_id`，新增 `ag.list_sessions` / `ag.save_session` / `ag.save_turn` / `ag.list_turns`；锁定 AgentTurnPayloadV1、completed/error/cancelled/gate_rejected/draft 状态映射、激活会话 eager-load 其余懒加载、工具摘要只读与 Diff 仅引用 |
| 2026-07-18 | v1.18 | 补齐 `ag.delete_session`：当前 workspace 级删除指定 AG 会话/回合/payload 历史记录，保留 DE 修改建议本体；前端无活动代理回合时从历史会话行删除指定会话 |
| 2026-07-18 | v1.19 | `ag_start_turn` 增 `open_doc_snapshots` 与 AgentReadContext 契约：已打开文档 read_doc/search_text/list_blocks/propose_edit/ReferencePayload 必须读取 LogicalState；DiffProjection 增 source 与基线元数据，支持 `draft_mode=open_session` 自动应用 |
| 2026-07-18 | v1.20 | 细化 active 文档 source：新增 `active_editor_session`，补 binding 过渡期以 session LogicalState 读取、HTML 无 block id 投影和整篇替换身份漂移守卫 |
| 2026-07-18 | v1.21 | 补齐 `HistTurn.rel_path/turn_id` 协议：历史消息必须带文档归属；AG 后端按当前文档分流历史，同文档可作背景，跨文档/无归属历史默认不得进入当前文档事实层 |
| 2026-07-18 | v1.22 | 同步启动恢复决议：恢复后的当前文档若已有 ED session LogicalState，即使 ProseMirror binding 尚未完成，也必须进入 AG 工作序列 |
| 2026-07-28 | v1.23 | 增加 BDocx 表格语义工具契约：`list_tables → table_ops`、会话/指纹校验、动态能力、富内容单元格保护与列宽边界。 |
| 2026-07-28 | v1.24 | BDocx TableCellShading：`list_tables` 投影单元格 `backgroundColor`，`table_ops` 增 `set_cell_background`，锁定 #RRGGBB/null、合并左上锚与富内容保持。 |
| 2026-07-28 | v1.25 | 新增 §5.2 BDocxCapabilityManifest 运行时声明；StyleOp 在 PendingDiff 前校验真实 mark/attrs/blockId/range，工具 Schema 与当前文档能力提示使用同一版本/hash。 |
| 2026-07-28 | v1.26 | 明确 StyleOp/CharAnchor 的 start/end 按 UTF-16 code unit 计数，与 ED JavaScript/ProseMirror 偏移平面一致。 |
| 2026-07-29 | v1.27 | BDOCX-IMAGE-AGENT-EDIT-01：新增 list_images 与 image_ops 接口，锁定活动会话图片实例、workspace 项目资源、动态锚/哈希、项目源文件保护及 manifest 同源 Schema。 |
| 2026-07-29 | v1.28 | BDOCX-IMAGE-ADVANCED-AGENT-OPS-01：list_images 增加 assetId、稳定 imageId、动态能力/边界；image_ops 增加缩放、上下移动和独立段落对齐。 |
| 2026-07-29 | v1.29 | BDOCX-IMAGE-COMPOSITE-IMPORT-01：同图 resize/layout/move 组合提案；新增 import_image_asset 与 edit_blocked；list_images 增相邻文本并明确非视觉识别边界。 |
| 2026-07-30 | v1.30 | AG-RICH-BLOCK-STRUCTURED-EDIT-01：活动富文档 `AgentEditableSnapshot` 改由 ProseMirror 层级块快照直投影；新增 `block_ops` 基线/锚/指纹/节点 Schema 批校验和结构化 Diff；BDocx replace_block/replace_document 明确拒绝。 |
| 2026-08-07 | v1.31 | AG-MSG-RENDER-01：§2.1 注明事件到达顺序即时序契约（Chunk→ToolRequest→ToolResult→DiffProposed→下一轮 Chunk，Channel FIFO）；`ag.save_turn` payload 的 `assistantMessage` 可含可选 `segments[]`（additive，恢复时序交错，旧记录降级） |
| 2026-08-08 | v1.32 | 对齐 agent-edit-1.0：ag_start_turn 增显式 runtime_profile 且 1.0 只允许 agent-edit；cancel 绑定后端 CancellationToken；基于 BR-AG-DATA-002/004/005 与 BR-AG-STATE-002 冻结 IntentResultV1/PromptDataEnvelopeV1/PromptPackageV1/CapabilityGrantV1 内部契约；终态首次锁定；新建文档统一 base=empty ChangeProposal，BuildMode 未接独立 Runtime 时拒绝 |
| 2026-08-14 | v1.33 | AG-1.0-IMP-CLARIFICATION-01：AgTurnEvent 增 ClarificationRequired 非终态事件（BR-SYS-STATE-007）；AgentTurnStatus 增 clarifying；SM-AG-01 澄清语义同步（澄清不锁存终态/不发 Done，用户补充经新回合、澄清等待可取消）。 |
| 2026-08-21 | v1.34 | 工作区资源操作基线重构：结构/删除工具统一为 plan_workspace_operation + DecisionRequest + execute_workspace_operation；禁止 Agent 直调低层 WS 文件命令或生成资源 DiffCard；新建使用 CreateDocumentBundle。 |
| 2026-10-28 | v1.36 | 直接工具schema将`_binderTurn`标必填；新模型分页统一`cursor/next_cursor`，参数与控制封套分别有限纠错，历史分页参数保留执行兼容。 |
| 2026-10-28 | v1.37 | 真实只读多工具回合复验后统一响应级控制：只读schema允许后续省略副本，合法只读副本只作观察；有副作用及旧冻结协议继续严格。已知文字定点检索块身份，非法游标仍拒绝。 |
| 2026-10-27 | v1.35 | 新AgentTurn传输改为授权业务函数直接暴露；`_binderTurn`承载响应级语义，历史批次回合按冻结版本续行，不改变逐项授权与确认/保存边界。 |
| 2026-10-29 | v1.38 | AG-CONTROL-ENVELOPE-CONTRACT-01：撤回 v1.37 的“只读schema允许后续省略副本”。schema按单次调用描述、无法表达“仅响应首个需要”，可选字段使唯一的只读调用先被schema接受、再被运行时判`AG_MODEL_CONTROL_MISSING`，连续三次即触发`AG_MODEL_CORRECTION_LIMIT`（见 turn t-1793264617525-6）。改为所有业务工具必填`_binderTurn`；运行时仍保留首个为主控制、相同只读副本只记观察；提示词与纠错说明同步明确“arguments顶层、不得嵌套params/calls封套、重试必须补全完整控制”。 |
| 2026-11-09 | v1.39 | DOCX-NATIVE-ALIGNMENT-01：清理 `§2` 测试边界遗留 LibreOffice 表述，收敛为“DOCX 转换或外部转换器”。 |
| 2026-12-06 | v1.40 | AG-WAVE3-FIX-01：登记 `ProjectReportV2`（`TERM-AG-021`）按人类裁决退场，AG 不再派生或发射 `project_report` 事件，`list_safe_events` 忽略历史遗留行；保留 `EvidenceLedger` 与 `Done.usage` 跨段/恢复口径。 |
