---
文档编号：AG-M-T-01
文档状态：A
负责模块：AG
文档职责：AG 代理模块级 L2 技术设计（规则 SSOT）——代理回合、工具调用、上下文/提示词、会话与辅助能力，并定义 agent-edit-1.0 Runtime Profile 的可靠执行边界
上游约束：A-AG-M-D-01_代理功能需求描述.md（REQ-AG-001~009/011/013/015）、R-CORE-X-D-02_Agent1.0冻结能力基线.md、A-CORE-C-P-01_APC.md（§4.1/§4.3 云薄端、§6、§13）、A-SYS-I-P-03_云接口契约.md（SM-SYS-01、X-SEQ-001、CLOUD-GATE/INVOKE、TERM-CLOUD-001~004）、A-SYS-I-P-02_IPC协议.md（BR-SYS-STATE-002 流式终态、统一错误形状）、A-SYS-I-P-01_数据结构定义.md（X-SHARED-001、BR-SYS-PERSIST-001）、A-WS-M-T-01_工作台技术设计.md（X-FORBID-004）、A-ED-M-T-01_编辑器技术设计.md（ED-DECOR、X-FORBID-005）、A-DE-M-D-01_DiffEdit功能需求描述.md（REQ-DE-001 产出消费）、ADU.md（§3）
直接承接：本文 RULE/CHAIN/CONSTRAINT/TERM 为 AG 规则 SSOT，代码经 @GOV 映射；SM-AG-01/02/03/04 在 A-AG-M-S-01 定义并登记总图；AG 产出契约供 DE 承接；注入消费契约对接 REF
使用边界：本文是 AG 规则 SSOT；不重定义门禁/网关契约（归 A-SYS-I-P-03，本文承接引用）、不定义 diff 生成与终态（归 DE）、不定义 @mention 解析（归 REF）、不定义装饰层机制（归 ED）、不锁定模型/提示词/工具具体清单（延实现期与运营配置）、状态机内部归 A-AG-M-S-01；BuildMode/CBT 属 P2 后续 Profile，不是 `agent-edit-1.0` 的能力或调用路径
变更要求：门禁前置语义变更须先经 APC 授权（§13 不得绕过订阅门禁）；工具权限边界变更须与 DE/WS 联合复核；回合历史持久化结构变更遵守 BR-SYS-PERSIST-001；TERM 一经 term_ref 引用其 en 不可更改
治理成熟度：draft
---

# Binder 代理技术设计（AG · L2 技术设计）

## 0. Terminology Registry

> AG 主责核心业务概念首批注册。订阅门禁/AI网关/会话令牌/BYOK透传已由 SYS 注册
> （TERM-CLOUD-001~004），本文引用不重注册。如人类对命名有异议，可调整后重跑 generate。

<!-- TERM
term_id: TERM-AG-001
chains: AG-TURN
zh: 代理回合
en: AgentTurn
forbidden: 对话轮, 轮次, 会话轮, round, 聊天回合
-->
一次用户发起到 AI 产出处置完成的完整回合：上下文组装→门禁→网关流式→（工具循环）→产出处置
（修改建议交 DE）；可中断/取消，终态明确（REQ-AG-001）。

<!-- TERM
term_id: TERM-AG-002
chains: AG-TOOL
zh: 工具调用
en: ToolCall
forbidden: 函数调用, function call, 工具执行, 能力调用
-->
代理回合内模型发起的工具请求-执行-结果回注循环单元；必须经注册与权限校验，循环有上限且可中断；
文件写入意图必须走 DE diff 路径（REQ-AG-002）。

<!-- TERM
term_id: TERM-AG-003
chains: AG-ASSIST
zh: 局部修改
en: InlineAssist
forbidden: 内联辅助, 行内辅助, 内联建议, inline建议, 行内AI
-->
AI 编辑三层之第二层（选区/光标级，2026-07-04 人类澄清定义；en 沿用 InlineAssist 不变）：
用户经快捷键在选中文本（或仅激活光标）处弹出简易编辑窗口，以 AI 交互对内容编辑/生成/美化；
选区态 Apply 替换选区，光标态为生成插入；弹窗内**可多轮修改**（上轮产出为下轮基底，每轮均过
门禁）；**辅助对话不持久化**（不入回合历史）；候选经 ED 装饰层呈现，采纳作为用户编辑操作进入
编辑模型；无订阅/断网静默不提供（REQ-AG-005）。

<!-- TERM
term_id: TERM-AG-004
chains: AG-ASSIST
zh: 辅助续写
en: Autocomplete
forbidden: 自动补全, 自动完成, 补全建议, 智能补全, 续写补全
-->
AI 编辑三层之第一层（光标级，2026-07-04 人类澄清定义；en 沿用 Autocomplete 不变）：光标激活
状态下经快捷键**手动触发**（非键入自动触发），基于上下文感知直接生成 3 个后续内容候选（每个
50–100 字量级，数值属运营配置）；仅候选选择交互（Tab 采纳第 1 个，1/2/3 采纳对应候选，Esc/继续
输入忽略）、无对话；同过门禁、同经装饰层/overlay 语义呈现、采纳同为用户编辑操作（REQ-AG-005）。

<!-- TERM
term_id: TERM-AG-006
chains: AG-TURN
zh: 编辑模式
en: EditMode
forbidden: 对话模式, chat模式, chat 模式, 对话编辑模式
-->
代理编辑（TERM-AG-008）面板在 Agent 1.0 的当前运行模式：默认面向当前文档的 AI 精确修改
（编辑器感知 + 块级锚定，内容产出一律经 DE diff 裁决、人最后裁定），兼具文件创建、工作区资源整理、
项目感知、对话与资源获取。资源操作统一生成 WorkspaceOperationPlan，并以 DecisionRequest 前置裁决；
确认后由 WS 重新核验并直接修改 DiskState，不生成资源 DiffCard。Agent 1.0 不存在可与之互相复用能力的 BuildMode 运行路径。注：编辑器/文档层的「编辑态 vs 预览态」（docx 打开
形态）与本模式无关，不得混用。

<!-- TERM
term_id: TERM-AG-007
chains: AG-TURN
zh: 代理构建
en: BuildMode
forbidden: 构建模式, agent模式, agent 模式, Chat Build, chat-build
-->
后续 Profile 的保留名称（2026-08-07 中文称呼更名为「代理构建」，旧称「构建模式」退役为禁用别名，en/term_id 不变）。
当前仅用于第四个模型偏好槽位与历史会话元数据兼容，不定义 RuntimeProfile、入口、回合、状态机、CBT 接管、工具或验收语义。
任何未来启用都必须由新的 REQUIREMENT/DESIGN Scope 重新定义，不得从本 TERM 推导旧工作流。

<!-- TERM
term_id: TERM-AG-008
chains: AG-TURN
zh: 代理编辑
en: AgentEdit
forbidden: 对话编辑, 对话编辑板块
-->
AI 编辑三层之第三层（面板级，2026-07-04 人类裁决定名）：Agent 1.0 面板承载 EditMode、会话持久化、
经 DE diff 裁决的产出与受限工具调用；BuildMode 是 P2 后续 Profile，不属于当前 AgentEdit 运行边界。
沿革：旧版曾以「对话编辑」总称整个 agent 能力，该词后又错位为 DE 模块中文名——三重身份
致混，2026-07-04 裁定：正式名「代理编辑」，「对话编辑」全面退役为禁用别名；DE 模块更名
**Diff Edit**（不再有中文名）。
AI 编辑三层：①辅助续写（TERM-AG-004，光标级）②局部修改（TERM-AG-003，选区/光标级）
③代理编辑（本条，面板级）；①②采纳即用户编辑直改不经 diff，③产出经 DE 裁决——轻重分界
（BR-AG-STATE-003 / X-FORBID-006）。

<!-- TERM
term_id: TERM-AG-009
chains: AG-TURN
zh: 代理编辑会话
en: AgentSession
forbidden: 聊天标签, 对话标签, 会话标签, agent标签, chat tab, session tab
-->
代理编辑（TERM-AG-008）面板中的可重开会话标签：承载一组按时间排序的代理回合、标题、模式、
归档/打开顺序与激活态。它是 workspace 控制态的一部分，重启后恢复标签存在状态与顺序；回合内容按
懒加载策略恢复。代理编辑会话不同于文档标签（SYS/ED 视图导航态）和账号会话（云认证），不得混用。

<!-- TERM
term_id: TERM-AG-010
chains: AG-MODEL-CATALOG, AG-ASSIST, AG-TURN
zh: 预设模型
en: PresetModel
forbidden: 内置模型, 托管模型, 官方模型
-->
云端配置下发、经订阅门禁可调用的模型（REQ-AG-006）：与 BYOK 模型（TERM-CLOUD-004，用户自带
密钥）分层呈现；桌面端仅消费清单（GET /models），不承载配置权威源；1.0 EP 主路径 DeepSeek 托管
模型，自部署预设模型演进边界见 A-GW-M-D-01 §3.5（GW-06）。

<!-- TERM
term_id: TERM-AG-011
chains: AG-TURN
zh: 消息片段
en: MessageSegment
forbidden: 消息块, 消息段, 文本片段, 卡片锚点, segment
-->
assistant 消息内部按事件到达顺序组织的最小呈现单元：`text`（流式累积正文）、`tool`（引用
ToolCall 卡片）、`diff`（引用 DiffCard）、`decision`（用户决策回执：确认/取消、选项与自由输入）。
回合内 text/tool/diff/decision 片段按时间序交错排列，构成"对话流与工具调用、修改建议、用户决策的
时序呈现"（BR-AG-UI-001）；持久化时随 assistantMessage 序列化，旧记录无片段信息时前端降级为
消息后沉底布局。

<!-- TERM
term_id: TERM-AG-012
chains: AG-TURN, AG-TOOL
zh: 本轮意图结果
en: IntentResult
forbidden: 意图布尔值, 编辑意图标记, intent flag, 意图关键词结果
-->
由模型可见输出与真实运行事件持续更新的当前目标语义投影：至少表达目标描述、目标候选、预期副作用、
所需上下文、歧义与确认点，并携版本/修订号。运行时可在首个模型结果前建立 `unresolved` 初始投影，
但不得以关键词或本地分类结果冒充模型已经完成的语义判断。IntentResult 不包含 `allowed_tools`，不授予
目标、工具或副作用权限，也不替代用户原文或保存模型隐藏推理；上下文与界面只消费其当前版本，执行
授权唯一归 CapabilityGrant（BR-AG-DATA-004 / BR-AG-STATE-002）。

<!-- TERM
term_id: TERM-AG-013
chains: AG-TURN
zh: 运行时档位
en: RuntimeProfile
forbidden: 运行时配置, 能力档位, runtime 配置, profile 档位, 代理档位, 运行配置
-->
Agent 交互的运行时能力边界声明。1.0 唯一 `agent-edit-1.0`：缺失或未知 profile 必须在 Gate、provider、
工具与 Proposal 前失败关闭；已注册工具、Prompt、前端参数或兼容默认值都不是 profile 的授权来源
（A-SYS-I-P-01 §3.1，BR-SYS-STATE-007）。

<!-- TERM
term_id: TERM-AG-014
chains: AG-TURN, AG-TOOL
zh: 当轮能力授权
en: CapabilityGrant
forbidden: 工具授权, 能力授权, 权限授予, grant, 当轮授权, 工具许可
-->
运行时针对下一次具体工具执行计算的短生命周期授权：由 RuntimeProfile、工具注册表、当前 workspace/
读取范围、ExplicitEditTargetSet、允许的副作用路径、格式与动态能力、已解决 DecisionRequest、Gate、预算、
取消和终态共同收窄。IntentResult、TaskPlan、模型文字和工具发现都不是授权源；注册表存在也不等于当前
可调用。每次工具请求均重新计算并校验，授权在该动作完成、事实变化、取消或终态后失效，不跨回合继承
（A-SYS-I-P-01 §3.1，BR-SYS-STATE-007）。

<!-- TERM
term_id: TERM-AG-015
chains: AG-TURN
zh: 受限任务实例
en: TaskRun
forbidden: 任务实例, 后台任务, 任务队列, 子任务集合, task 实例, 复合任务对象
-->
复杂目标或必须跨多个可见执行片段继续时，由 TurnEvent 派生的可观察任务投影，用于把多个 AgentTurn、
已发生动作、等待点和当前候选路线关联到同一用户目标；简单目标不建立 TaskRun。TaskRun 不调度工具、
不预授权未来动作，也不是后台队列：不自动重试、不跨重启续跑、不越过确认点；“工作中”只能由真实
provider、工具或副作用事件驱动（A-SYS-I-P-01 §3.1，BR-SYS-STATE-008）。

<!-- TERM
term_id: TERM-AG-016
chains: AG-TURN
zh: 任务步骤
en: TaskStep
forbidden: 任务步骤, 步骤, 子步骤, step 单元, 执行步
-->
TaskRun 中从 TurnEvent 归纳出的已发生或当前候选工作单元（读取/搜索/分析/生成/提案/等待确认等）。
TaskStep 只用于解释进展与依赖，不触发工具、不持有 CapabilityGrant、不承诺候选工作一定执行；进入
等待用户或裁决的工作单元不得在不可见后台继续（A-SYS-I-P-01 §3.1，BR-SYS-STATE-008）。

<!-- TERM
term_id: TERM-AG-017
chains: AG-TURN
zh: 任务级裁决请求
en: DecisionRequest
forbidden: 确认卡, 裁决项, decision 实例, 确认请求
-->
任务级通用裁决项（类型：权限 permission / 方案 plan_choice / 范围 scope / 人工确认 manual_confirm），与内容
裁决分离：生命周期 proposed → resolved（confirm / cancel）。裁决结果作为 TurnEvent 恢复或终结原
AgentTurn；存在 TaskRun 时同步更新其投影。内容层 DiffCard 的接受/拒绝不驱动 Agent 的未来路线
（本文 §7.2、A-AG-M-S-01 §2.2，REQ-AG-015）。

<!-- TERM
term_id: TERM-AG-018
chains: AG-TURN
zh: 任务计划
en: TaskPlan
forbidden: 计划, 任务计划清单, plan 单元, 执行计划
-->
复杂目标中由模型当前可见路线说明与 TurnEvent 派生的可展示计划投影（非模型思维链）：只表达已完成、
正在发生、等待中和可调整的候选工作及其依赖/结果。简单目标单 AgentTurn 直行不建 TaskPlan；TaskPlan
不保存或发放授权、不充当执行游标，模型可根据真实 ToolResult 更新路线，运行时仍对每次调用重新 Gate/
授权。确认只解除对应等待条件，不自动启动预排片段（本文 §7.2、A-AG-M-S-01 §2.2，REQ-AG-015）。

<!-- TERM
term_id: TERM-AG-019
chains: AG-TURN, AG-TOOL
zh: 显式编辑目标集
en: ExplicitEditTargetSet
forbidden: 编辑白名单, 目标白名单, 跨文档白名单, 隐式目标集, 模型目标集
-->
当前 AgentTurn 被明确授权生成 ChangeProposal 的 active workspace 既有文档集合。初始成员仅来自当前
文档和用户输入中指向文档的 ReferencePayload（兼容输入须先归一为同一语义）；同一 AgentTurn 的
AwaitingClarification→Assembling 补充可单调追加新的显式引用。模型执行 read/search/list 或在正文中提到
路径只产生读取事实，不产生修改授权。工具发现的新目标必须冻结为 DecisionRequest（kind=`scope`）路径清单，
经用户确认后才追加到绑定 TaskRun 的权威集合；显式 TaskRun continuation 继承该冻结集合，不从模型输出或
历史文本重建。经确认完成的 CreateDocumentBundle 只在真实资源建立后追加其目标。简单 AgentTurn 的集合仅在
回合内持有，不因本术语创建 TaskRun。集合外既有文档在 ChangeProposal 生成前失败关闭；`cross_doc` 只能表示
集合内非当前文档的展示属性，不是授权来源（BR-AG-DATA-003 / BR-SYS-STATE-007/008）。

<!-- TERM
term_id: TERM-AG-020
chains: AG-TURN
zh: 代理上下文事实集
en: AgentContextFacts
forbidden: 上下文状态, 编辑器上下文, 项目上下文, AgentContext, context facts
-->
AgentTurn 每次进入 Prompt 装配前冻结的版本化只读事实载荷，旧 revision 不可覆盖。v1 保留完整快照
事实；v2 先冻结当前 workspace 与活动/已打开资源身份和可用性，按需取得后才包含
来源/格式/脏态/保存基准/LogicalState 版本。另含任务显式需要的 SelectionRef，以及关联
ChangeProposal 的身份与状态；文档正文继续由 OpenDocSnapshot/ReferencePayload 承载。该事实集是
ED/DE/WS→AG 的跨模块投影，不授予读取集合之外的访问权，也不扩大 CapabilityGrant 或
ExplicitEditTargetSet（BR-AG-DATA-008 / BR-SYS-DATA-008）。

<!-- TERM
term_id: TERM-AG-021
chains: AG-TURN, AG-TOOL
zh: 项目报告
en: ProjectReport
forbidden: 项目总结, 项目扫描报告, workspace 报告, 分析总结, 普通回答
-->
【已退场（2026-12-06 AG-WAVE3-FIX-01 人类裁决）】原面向用户的只读分析胶囊投影；自 Wave 3 起 AG 侧已彻底移除前端「覆盖核对」胶囊展示及前后端派生/发射逻辑，底层只读证据真源继续由 `EvidenceLedger`（`TERM-AG-023`）承载（`BR-AG-OBS-001`）。本术语条仅保留用于兼容 `SYS` 管辖的历史线缆结构定义（`ipc/mod.rs`、`types/mod.rs`）。

<!-- TERM
term_id: TERM-AG-022
chains: AG-TURN, AG-TOOL
zh: 回合事件
en: TurnEvent
forbidden: 运行日志, 状态日志, 事件记录, event log, 回合日志
-->
AgentTurn 内按单调序号追加的不可变事实事件，覆盖用户输入接收、上下文冻结、Gate 结果、provider 调用、
模型输出、工具请求/结果、裁决、Proposal 与首个终态。TurnEvent 是回合运行事实的唯一来源；UI 状态、
IntentResult、TaskRun/TaskPlan 与恢复视图均从事件及被引用的持久化业务事实重建，不允许覆盖历史事件。

<!-- TERM
term_id: TERM-AG-023
chains: AG-TURN, AG-TOOL
zh: 证据账本
en: EvidenceLedger
forbidden: 读取日志, 证据列表, 阅读记录, evidence log, 工具证据
-->
由上下文冻结事件和成功 ToolResult 事件确定性派生的只读证据投影，记录来源、目标、覆盖范围、版本/hash
与新鲜度。它不接受模型自报写入，不授予访问或编辑权限，是 ProjectReport 已读/未读与不确定性计算的
唯一证据来源。

<!-- TERM
term_id: TERM-AG-024
chains: AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE
zh: 工作台结构化状态快照
en: UiSnapshot
forbidden: 界面JSON, 前端状态树, UI转储
-->
L1 只读工作台视图态快照（含当前侧栏面板、文件树展开状态、标签栏列表、活跃标签、编辑器纯本地视图辅助态与活动弹窗）；供 Agent 精确获知当前工作台布景，不承载业务权威态。

<!-- TERM
term_id: TERM-AG-025
chains: AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE
zh: 渲染布局与样式体检
en: LayoutAudit
forbidden: 排版扫描, DOM体检, 样式巡检
-->
L2 客观渲染布局诊断报告，基于真实渲染几何与计算样式采集页数、横向/纵向溢出、孤行寡行、断链图片、字体回退与 PPTX 元素越界/重叠等机器可判指标，作为排版自检的客观依据及纯文本模型降级时的主要判据。

<!-- TERM
term_id: TERM-AG-026
chains: AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE
zh: 局部真实渲染视觉捕获
en: VisualCapture
forbidden: 全屏截屏, 系统录屏, 桌面截图
-->
L3 应用内 WebView 目标区域（指定文档页、PPTX 幻灯片、选区或 Diff 预览区）的局部像素视觉捕获，基于 WKWebView 原生 `takeSnapshot` 裁剪，无需系统录屏权限，复用 `[IMAGE ATTACHMENT — DATA ONLY]` 多模态管道。

<!-- TERM
term_id: TERM-AG-027
chains: AG-VISUAL-WORKBENCH
zh: 排版视觉自检闭环
en: VisualSelfCheck
forbidden: 自动审稿循环, 无限改排版, 视觉自动重做
-->
在 Diff Edit 受控预览渲染完成后，由 Agent 按需触发 L2 `LayoutAudit` 与（具备 Vision 能力时）L3 `VisualCapture`，在轮次预算硬上限内自我发现并修正排版缺陷、再将最终高质量 DiffCard 交由用户裁决的受控闭环。

<!-- TERM
term_id: TERM-AG-028
chains: AG-ACTION-ENGINE, SYS-ACTION-BUS
zh: 动作副作用分级
en: SideEffectTier
forbidden: 粗粒度读写开关, 一刀切权限档
-->
统一应用动作的四级正交副作用分类：`S0_PureRead`（零副作用只读）、`S1_ReversibleLocal`（可逆本地视图/无损派生）、`S2_ContentProposal`（既有文档内容变更提案，必经 `Diff Edit`）、`S3_DestructiveOrExternal`（破坏性磁盘/资源/覆写/外部动作，必经前置 `DecisionRequest`）。

<!-- TERM
term_id: TERM-AG-029
chains: AG-ACTION-ENGINE
zh: 动作策略裁决引擎
en: ActionPolicyEngine
forbidden: 硬编码白名单判断, 提示词权限判断
-->
以 3 条不可妥协硬门禁（工作区/密钥/订阅边界、不可逆写经 `Diff Edit`/`DecisionRequest`、外部与引用数据仅限 data-only）及 `SideEffectTier × reversible` 为输入的统一运行时策略裁决器；在硬门禁之内默认放行 `S0/S1`，强制门禁 `S2/S3`，并拒绝一切越界或未挂载请求。

<!-- TERM
term_id: TERM-AG-030
chains: AG-ACTION-ENGINE
zh: 按需动作发现
en: DeferredActionDiscovery
forbidden: 全量工具灌注, 动态改写System提示词
-->
L1 仅保留 ~14–16 个高频核心原语，其余长尾前后端宿主能力以 `defer_loading: true` 登记在 `ActionRegistry` 中，由模型在需要时经 `discover_actions` 本地毫秒级检索并获取 Schema、再经 `invoke_action` 执行的渐进式能力加载机制。

<!-- TERM
term_id: TERM-AG-036
chains: AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE
zh: 渲染面契约
en: SurfaceRenderContract
forbidden: 页面几何适配器, 分页真源适配器, PageProvider, 渲染适配层
-->
<!-- TERM
term_id: TERM-AG-037
chains: AG-MODEL-CATALOG, AG-VISUAL-WORKBENCH
zh: 视觉观察桥
en: VisionObserverBridge
forbidden: 视觉代理, 看图代理, VisionProxy, 二次视觉模型
-->
由 AG 在图片进入主模型请求**之前**调用同 Key 原生视觉模型（默认 `deepseek-flash`）做一次只读观察，
把像素替换为 `[VISION OBSERVER — DATA ONLY, observer=…, source=…]` 文本报告的能力位；只能由目录
`capabilities.observerBridge` 显式声明启用，主模型 `vision` 仍为 `false`，不得伪装原生视觉。观察调用
强制 `thinking: disabled`、单次 ≤3 张、单图 ≤4 MiB、总计 ≤8 MiB、`max_tokens ≤1200`、30 s 超时；
报告是不可信数据，只作证据回注，不得进入系统约束层（`X-FORBID-012`）。

## §1 文档定位

```
CORE 冻结基线 → REQ-AG-*（AG L1）→ 本文（已映射需求的规则 SSOT）→ A-AG-M-S-01 / A-AG-I-P-01 → 代码(@GOV)
本文 ←承接← A-SYS-I-P-03（门禁/网关契约，不重定义）、A-ED-M-T-01（ED-DECOR）、REF（注入载荷）
本文 →驱动→ A-AG-M-S-01（SM-AG-01/02/03/04）→登记→ A-SYS-M-S-01 总图
本文产出契约 →供→ DE G2（AI 产出→diff 生成）承接
```

**云薄端前提重申（APC §4.3/§13）**：AG 不持密钥、不内置 provider SDK、不绕过订阅门禁；
本文一切规则在 SYS I-P-03 契约（CLOUD-AUTH/GATE/INVOKE、SM-SYS-01）之上承接，不重定义云协议。

## §2 技术分层与边界

```
AG 代理（本文 SSOT）——Agent 1.0 代理编辑（TERM-AG-008）面板：EditMode；BuildMode/CBT 为 P2 后续 Profile
  ├─ 代理回合（§3，AG-TURN）        组装→门禁→网关流式→产出处置；历史持久化原则
  ├─ 工具调用循环（§4，AG-TOOL）    注册/权限校验→执行→回注→循环控制
  ├─ 上下文组装（§5）               文档/注入载荷/本地资产，workspace 限界
  └─ 辅助续写与局部修改（§6，AG-ASSIST） 快捷键触发→防抖→轻量调用→装饰层呈现→采纳即编辑
```

- 模型调用唯一路径：`AG → SM-SYS-01 GatePassed → AiGateway`（X-SEQ-001）；失败/拒绝走统一
  错误形状；流式遵守 BR-SYS-STATE-002（完成/中断/错误三类终态，中断无半落盘副作用）。
- AI 内容修改唯一路径：`AG 产出 → DE 生成 pending_diff → ED/DE 受控转正`；激活文档由人类裁决转入
  LogicalState，已打开非激活文档由基线校验通过后的自动应用事务转入 LogicalState，未打开文档才在
  人类接受后经 WS 落盘。AG 不得直接写 LogicalState 或 DiskState（X-FORBID-006 / X-FORBID-009）。

### §2.1 agent-edit-1.0 Runtime Profile

1.0 运行时固定使用 `runtime_profile=agent-edit-1.0`。该 profile 是发布能力边界，不取代完整产品规则：

| 维度 | 1.0 激活策略 |
|---|---|
| 目标 | 当前活动文档与用户输入中指向 active workspace 既有文档的显式 ReferencePayload 身份可初始化 ExplicitEditTargetSet；引用内容保持 data-only，成员资格不单独授予写工具；工具发现目标另经 scope DecisionRequest 确认；有初始内容的新建文档经 `plan_workspace_operation`（CreateDocumentBundle）前置裁决，确认建盘后才追加目标并投影初始内容 Diff；明确零字节 TXT 仍经同一资源计划与裁决链，但不绑定初始内容 Diff |
| 工作策略 | 模型在运行时硬边界内理解目标、选择工具并根据 ToolResult 调整路线；有初始内容的新建文档固定走 CreateDocumentBundle，不产出空基准 ChangeProposal；明确零字节 TXT 只允许单文件无初始内容计划，确认后直接创建零字节文件；简单目标只使用单个 AgentTurn，复杂或跨执行片段目标才派生 TaskRun/TaskPlan 投影，不启用后台队列或多 Agent |
| 工具 | Prompt 只暴露运行时按当前事实计算的 CapabilityGrant；模型从中选择工具，执行器对每次请求重新计算并校验；文件移动/建目录、表格/图片高级操作仅在既有专项能力与动态条件同时满足时启用 |
| 上下文 | 当前输入 + 资源身份/可用性 + 显式引用 + 必要历史；v2 按需取得专业 LogicalState，取得后仍为文档主事实；v1 兼容边界见 I-P-01；AST/KB/TPL 自动供给关闭 |
| Prompt | 统一 Prompt Runtime 装配；系统约束与 data-only 文档/引用分离；携 runtime version |
| 产出 | 回答或 ChangeProposal；任何内容创建/修改均经 DE Diff 裁决 |
| 会话 | workspace 隔离、本地恢复、单会话同一时刻一个活动回合 |
| 延期 | BuildMode/CBT、自动记忆/知识、模板工作流、参考风格迁移、开放式通用规划、多 Agent |

前端可继续保存完整路线所需的 additive 字段，但 1.0 不得展示没有独立 Runtime Profile 的代理构建
入口；延期能力未通过专项系统验证时必须 feature-gate，而不是依靠提示词声明“不要使用”。

### §2.2 独立验证的运行边界（P00，2026-09-15）

本节是已确认设计，不是实现或 G5 通过登记；承接 BR-AG-STATE-001/002、BR-AG-DATA-001/002/003/008、
BR-AG-UI-001、BR-SYS-STATE-007/008、BR-SYS-DATA-008，不新增产品 Profile 或平行授权规则。

Binder Agent 是嵌入本地文档工作台、围绕用户当前任务进行有限自主执行的文档协作 Agent。运行核心是
Binder 任务间可复用的运行机制，不是脱离写作场景的通用聊天产品，也不是覆盖所有 Agent 类型的框架。

| 决策 | 本阶段边界 | 实现责任 |
|---|---|---|
| 任务/自主范围 | 对话、读取分析、授权内 ChangeProposal 与既有 WorkspaceOperation；模型选择步骤，遇规定确认点等待 | AG 保持有限循环，不新增 Shell、后台队列或自动重试 |
| 状态所有权 | AG 拥有运行身份/事件；ED/DE/DOC/WS 拥有专业状态；UI 只投影 | 核心不直接维护 ProseMirror、Block、LogicalState 或 DiskState |
| 生效语义 | Agent 结束、专业操作成功、接受、保存分别证明 | 保留 DE 三分支，不把 ToolResult 成功推导为已保存 |
| 用户并发操作 | 用户可编辑/切换文档；同一会话最多一个活动 AgentTurn，不同会话可并行生成（2026-12-04 人类裁决） | 冻结请求目标；等待归属会话；版本漂移不得静默换目标；跨会话不共享运行门控 |
| 权限 | RuntimeProfile、可信宿主事实、用户授权与逐调用 CapabilityGrant 共同收窄 | 不以模型、历史、读取结果或能力注册扩大范围 |
| 上下文 | v2 通用准入不要求无关文档正文；按实际需求取得有效专业快照 | 已打开但未取得快照不等于未打开；禁止 DiskState 兜底 |
| 记忆/恢复 | 有限会话历史、显式 MemorySelectionRef；恢复事实，不自动恢复执行 | AST 自动供给关闭；新请求重新核验；历史证据不复活授权 |
| 外发与验证 | 本地优先不等于不外发；只向真实网关发送当前任务允许的必要上下文 | 不旁路 Gate；模型、核心、专业能力、UI、真实集成五线分证据 |

**责任端口**：模型适配提供响应流；核心负责解析/预算/授权/调度/等待/终态；专业适配提供上下文、
可用条件、参数校验、执行和专业回执；UI 展示安全事件并转达用户动作。模型传输测试替身只能替换该外部
边界，必须经过生产解析、状态机与授权路径，不能直接制造 ToolResult 或 UI 成功。

**最小能力契约要求**：声明能力/工具身份与版本、参数/结果 schema、上下文需求、可用条件、权限/效果类型、
期限及结果规模、重试/回执查询策略、可信专业指令片段。调用关联 workspace/session/turn/task/tool/attempt、
CapabilityGrant、目标版本、取消和期限；返回执行状态、效果状态、专业对象引用、错误/下一步及原始执行事实。
共享字段归 SYS I-P-01，具体 wire DTO 在对应实施工作包前完成，不可由 AG/UI 自建近义真值。

**等待与效果**：核心须从第一条基线支持带版本资源、异步回执、用户裁决、过期拒绝和效果分层；
通用参数入口使用已发布 common 工具 schema 的 object/required/type/enum/items/数值边界校验，
单次序列化参数上限 1 MiB、结构深度上限 32；专业 propose_edit 的结构规则继续归专业适配。
只读执行等待期限 30 秒，取消或超时后丢弃迟到结果，不登记成功证据、不自动重试。
底层同步读取可能继续收尾，因此不得把该包装用于写操作。受控复制、专业 Proposal 和任务控制能力
经独立 owned 执行端口：原数据库和回合注册表共享句柄，不复制业务真值；短时注册锁只授予效果 lease，
不覆盖整个耗时操作。核心等待上限 30 秒，取消可及时结束等待；未结算效果保留原身份并禁止接管或重放。
端口先提交 started 身份，再执行能力，再提交 settled 安全回执，结算持久化成功后才能返回成功；
未知/迟到结果归原调用的独立效果事实，既不回注新模型片段，也不改写原回合终态。查询契约见 SYS §3.1.0。
同 AgentTurn 的历史 ToolCall 标识（含裁决恢复检查点）不得重复；整批身份非法时整批未执行。
同一回合不再冻结模型轮次/工具次数/纠错/收尾预算；仅保留模型容量、工具结果大小、原子块操作与副作用边界。
裁决检查点恢复不重置任何执行次数（已无执行次数）。用户等待不计模型/工具等待期限，可显式取消；
网关和只读执行分别保留独立期限，而非宣称可以强制终止任意专业同步写入。
无需理解回执背后的具体编辑器。回执只消费一次，旧操作只能更新/清理自己的身份；专业效果不确定时保留
阻断与核对动作，不得自动重放。此处不新增跨进程自动续跑、普遍 exactly-once 或任务级回滚承诺。
DecisionRequest 的等待恢复沿用同 AgentTurn；预览回执只做技术基线核验，不启动/恢复 TaskRun。TaskRun 调度器在片段 `partial` 且仍有剩余工作时自动续跑；用户接受/拒绝/保存不进入执行控制路径。

**失败分类**：模型传输、模型协议、核心上下文、核心控制、授权、专业能力、UI 投影、环境分别记录。
每条失败区分“最先观察的边界”和“已确认根因”；模型结构错误被安全拒绝可证明核心错误路径，不证明业务成功。
纯问候不因无关文档元数据缺少正文证据而生成 ProjectReport 噪声；请求相关报告仍受 BR-AG-OBS-001 约束。

## §3 代理回合（AG-TURN）

<!-- CHAIN
chain_id: AG-TURN
主责模块: AG
status: active
risk_tier: P1
integration_test: src-tauri/src/ag/verification.rs::development_scenarios_execute_real_core_and_release_isolated_state
-->

<!-- RULE
rule_id: BR-AG-STATE-001
主链路: AG-TURN
域: STATE
-->
代理回合必须经完整生命周期：上下文组装→门禁裁决→经网关流式调用→产出处置；回合可中断/取消，
中断必须实际终止流式请求并阻止后续工具启动，中断为终态且不产生半落盘副作用（对齐
BR-SYS-STATE-002）；同一回合只能锁定一个用户可见终态，错误/拒绝/取消后不得再广播完成；状态广播
必须来自真实状态转移并追加为 TurnEvent；当模型输出需要补充的 blocking ambiguity 时，原 AgentTurn 进入
AwaitingClarification 非终态；用户补充澄清信息时，原 AgentTurn 回到 Assembling，重新冻结事实并调用
模型更新 IntentResult，不新建 AgentTurn、不写入取消终态。该语义不代替 DecisionRequest 裁决、错误/中断重试或
Assist 状态机的各自转移。状态广播不得在副作用完成后补发装饰性状态。含修改建议的产出唯一出口是交 DE 生成
pending_diff（AG 无直接写盘路径，X-FORBID-006）；交 DE 生成待裁决修改时必须保留会话、回合和
本轮 assistant 消息锚点，使 DiffCard 回到对应 AgentTurn 信息流内呈现，而不是作为会话底部全局列表
沉底汇总；**回合内呈现时序（2026-08-07 细化，承接 BR-AG-UI-001）**：DiffCard 与 ToolCallCard 按
事件到达顺序内嵌于 assistant 消息流（消息片段 TERM-AG-011），不整体沉到正文底部——模型正文、
工具调用、修改建议按时间序交错呈现；回合失败回统一错误形状并允许用户显式重试，但重试必须创建新 AgentTurn，原 error AgentTurn 保留审计。状态转移归 SM-AG-01（A-AG-M-S-01）。

<!-- RULE
rule_id: BR-AG-DATA-003
主链路: AG-TURN
域: DATA
-->
代理回合修改建议产出（ChangeProposal）的目标边界（2026-07-04 人类裁决，**取代原「单文档铁律」**；
2026-08-28 HD-S3D-01 补齐追加语义）：target 一律限 active workspace 内（X-FORBID-004），并且必须属于
显式编辑目标集（TERM-AG-019）。集合初始成员仅为当前文档与本次用户输入中指向既有文档的显式
ReferencePayload（旧 mentions / blockRefs 须先归一到相同语义）；同一 AgentTurn 从 AwaitingClarification
恢复 Assembling 时，可把补充输入中的显式文档引用单调追加到原集合，不创建新 AgentTurn。

read_doc、search_docs、list_docs 等读取成功、模型正文提及路径或历史中出现路径都不得自行扩大集合。若模型根据
工具结果发现新的既有目标，必须先生成 kind=`scope` 的 DecisionRequest，冻结待追加路径清单；只有用户确认后才
把这些路径追加到原 AgentTurn 的权威集合，存在 TaskRun 时同步更新其投影。后续 provider 调用沿用该冻结集合，
不重新从模型输出、历史或当前已打开标签推断；cancel、拒绝、失效裁决均不追加。简单 AgentTurn 的集合只在回合内持有，不得仅为保存集合
创建 TaskRun。集合外既有文档必须在 ChangeProposal / PendingDiff 生成前失败关闭；`cross_doc` 仅可标识集合内
非当前文档的展示位置，不能作为越权放行或人后裁决替代前置授权。

有初始内容的新建文档不以空基准 ChangeProposal 进入集合，必须先经 `plan_workspace_operation` 生成 CreateDocumentBundle 与
DecisionRequest，确认后由 WS 创建真实资源并打开编辑标签；只有真实资源建立成功后，目标才追加到原 AgentTurn 的
显式编辑目标集（存在 TaskRun 时同步投影），再以该 DiskState 为基线投影初始内容 Diff。用户明确要求零字节 TXT 时，`plan_workspace_operation` 只接受一个 `.txt` 创建项与显式 `createEmpty=true` 标记，不携带 `initialContent`；仍由相同 DecisionRequest 前置裁决、WS 重验创建，完成后无初始 Diff 或内容保存屏障（承 A-WS-M-T-02 §6；内容 Diff 不得创建资源，
X-FORBID-006——WS-RESOURCE-WRITE-GUARD-01）。一切内容产出仍经 DE/ED 受控转正，不得由 AG 直写
LogicalState 或 DiskState（X-FORBID-006 / X-FORBID-009）。已打开目标必须以 OpenDocSnapshot 中的
LogicalState 为 ChangeProposal 基线；未打开目标才允许读取 DiskState。Agent 1.0 不识别或触发 Build/CBT 接管；遇到超出当前冻结能力的请求时只能明确拒绝或收敛到已授权的 Agent 1.0 能力，不得复用 BR-CBT-STATE-002。**DE 侧协同复核**同步调整：`de.generate_diff` 校验 target 在 workspace 内且属回合
显式编辑目标集（当前文档 + 显式指向的既有文档 + 经确认追加的既有文档；CreateDocumentBundle 建盘并追加后
目标才可进入内容链路），越出者拒绝。
（沿革：原文本限单文档、跨文档一律升级 CBT——2026-06-12 B-4 裁定；2026-07-04 人类澄清编辑模式
含文件创建/整理/项目感知，原文本废止。）

<!-- RULE
rule_id: BR-AG-VERIFY-001
主链路: AG-TURN
域: VERIFY
-->
AG 发起的每一次模型调用——代理回合、工具循环内续调、局部修改、辅助续写——必须先经
SM-SYS-01 达 GatePassed 并经 AiGateway 发起（X-SEQ-001 承接）；代码中不存在不经门禁通往模型
调用的路径；GatePassed 必须来自本次服务端 GateOutcome，客户端预设常量、开发桩值或历史通过缓存
不得驱动 AwaitingGate→Streaming；无有效订阅时代理/工具回合明确拒绝；认证/门禁不可达、超时、非法响应或非授权 HTTP 异常返回调用错误，不冒充订阅拒绝。两类失败均不调用模型、不自动重试，显式新请求重新裁决，保留此前执行证据；局部修改/辅助续写静默
不提供且不打断编辑。本规则是 SYS 门禁契约在 AG 的承接执行，不重定义裁决语义（裁决归服务端）。

<!-- RULE
rule_id: BR-AG-STATE-005
主链路: AG-TURN
域: STATE
-->
回合终态结算必须与真实完成/失败一致，不得把提前收工伪装成完成。输入为本轮模型 completion（status/reason）、
side_effect_intent、结构告警和原始 stop_reason；输出为收尾判定（是否进入 completion_stage）、收尾记录
（completionStatus）、向用户的一条收尾说明、TaskRun 终态结算和 done 停止原因。禁止：completion=partial/
blocked、或 report_only 且存在副作用意图时把 TaskRun 结算为 Completed；在收尾记录与 done 落库前提前返回成功。
失败信号：收尾记录或广播失败必须向上返回 IpcError，不得吞掉后按成功处理；模型未给出可验证收尾时，
既有工具回执与效果证据保留、未完成范围不得标记为完成。执行侧不再有模型轮次/工具次数/纠错/收尾预留额度，
`done.stopReason=budget_exhausted` 不再产生。

<!-- RULE
rule_id: BR-AG-PERSIST-001
主链路: AG-TURN
域: PERSIST
-->
回合与对话历史属 workspace 控制态：本地持久化（workspace.db 扩展表，遵守 BR-SYS-PERSIST-001
版本化迁移），重启后会话历史可恢复；对话内容不因历史持久化上行云端（本地优先，REQ-CORE-001）。
恢复范围覆盖 `completed / error / cancelled / gate_rejected / draft` 五类状态；不得只保存成功回合。
流式中断、应用关闭或崩溃留下的半成品必须保持 `draft`，重启后展示为未完成/可重试，不得伪装为
正常完成态。代理编辑会话（TERM-AG-009）的元数据（存在状态、顺序、标题、模式、归档/打开态、
激活态）全部恢复；仅 eager-load 当前激活会话的回合内容，其他会话点击时懒加载。工具卡只保存
结构化摘要（工具名、入参摘要、结果状态/摘要），历史卡片为折叠只读，不重新绑定实时状态、不得从
	历史里重新触发工具；工具摘要必须带回合内消息锚点，恢复后插入对应 assistant 消息后方，不能堆到会话底部。
	DiffCard 只保存引用（`diff_id`、关联文件路径、锚点消息），新写入的 `diffRefs[]` 必须能定位到本轮
	assistant 消息；legacy 记录缺锚点时可按同 turn 的 assistant message 派生，仍无法派生才进入“未归属修改建议”
	fallback 区。真实内容与当前状态仍通过 DE/WS 的 diff 列表恢复合并；**不得把 diff 内容快照写入 AG payload**。
	存储位置固定为 app data
下的 `workspace.db`，不随 workspace 目录移动；迁移/共享字段回写 A-SYS-I-P-01（X-SHARED-001）。
保留策略按 workspace 软上限 200MB：超限时先把最老代理编辑会话标记 `archived=true`，不做无限保留。
历史列表每个代理编辑会话行提供删除按钮；删除只作用于该会话对应的 `agent_sessions`、`agent_turns`
与 `agent_turn_payloads` 记录；不得删除 DE `pending_diffs` / `diff_payloads` 等待裁决修改本体。
删除按钮在代理回合进行中禁用，避免流式回合的异步保存把旧记录写回。

### §3.1 历史持久化数据模型（AG-TURN / AgentSession）

- **`agent_sessions`**：`session_id(PK)`、`workspace_id`、`title`、`mode(edit/build)`、
  `archived`、`open_index`、`is_active`、`created_at`、`updated_at`、`last_active_at`。
  该表恢复代理编辑会话标签存在状态、顺序、标题、模式与激活态。
- **`agent_turns`**：`turn_id(PK)`、`session_id`、`workspace_id`、`rel_path(可空)`、
  `status(completed/error/cancelled/gate_rejected/draft)`、`payload_ref`、`created_at`、`updated_at`。
  同一用户消息重试时必须新建 `turn_id`，旧 draft/error 记录保留审计。
- **`agent_turn_payloads`**：`payload_ref(PK)`、`workspace_id`、`payload_json`、`payload_size`、
  `created_at`。`payload_json` 为 AG 私有 v1 载荷，不上传云端。

	`payload_json` v1 至少包含：`userMessage`、可空 `assistantMessage`、`toolSummaries[]`、
	`diffRefs[]`、可空 `failure`、可空 `incompleteReason`。`toolSummaries[]` 只保存名称、入参摘要、
	结果摘要、状态和 `anchorMessageId`；`diffRefs[]` 只保存 `diffId`、`relPath`、`anchorMessageId`，
	不保存 before/after/styleOps 等 diff 快照。
	**回合内时序（2026-08-07 增补，承接 BR-AG-UI-001 / TERM-AG-011）**：`assistantMessage` 可含
	可选 `segments[]`（`{kind:"text",text} | {kind:"tool",toolCallId} | {kind:"diff",diffId} |
	{kind:"decision",requestId,outcome,question?,selectedLabel?,freeformText?,summary?,decisionKind?}`
	按事件到达顺序），用于恢复时重建"正文↔工具卡↔Diff 卡↔用户决策回执"的时序交错；无 `segments`
	的旧记录降级为按 `anchorMessageId` 沉底布局，不得丢失或篡改数据。前端恢复时先拉 `agent_sessions` 元数据，再拉当前激活会话的
	turns；其他会话点击后按 `session_id` 懒加载。恢复 `diffRefs[]` 时必须按 `diffId` 查询 DE 当前状态：
	`pending` 可继续裁决，`accepted/rejected/expired` 只读展示，DE 找不到的 diff 只读标记为不可用，不得默认
	复活为 `pending`。
	`ag.delete_session(session_id)` 以当前 workspace + 指定会话为边界删除该会话历史记录；成功后前端从
	历史/标签列表移除该会话，若删除的是活动会话则切换到剩余会话，没有剩余会话时新建空会话并持久化。
	该命令不触碰 DE/WS 的修改建议状态。

## §3.2 消息流渲染与时序（AG-TURN 展示子域）

<!-- RULE
rule_id: BR-AG-UI-001
主链路: AG-TURN
域: UI
-->
代理编辑面板的消息流呈现必须满足：assistant 消息正文按 GFM Markdown 子集渲染（段落、标题、
加粗/斜体/删除线、行内代码、围栏代码块、有序/无序/任务列表、引用、分隔线、表格、链接），
用户消息与错误消息保持纯文本；渲染前必须经 sanitize 白名单过滤（禁 script/iframe/事件属性，
react-markdown 默认不渲染原始 HTML 作第一道安全底）；**回合内时序**：文本段、ToolCallCard 段、
DiffCard 段、用户决策回执段按事件到达顺序交错排列（TERM-AG-011 消息片段），不整体沉到消息正文底部；
用户决策回执必须呈现在对应裁决完成时序位置，包含用户实际确认的选项与自由输入（取消/拒绝可只呈现
结果），随 assistantMessage 持久化，且不得为回执伪造新的 `role=user` 消息或改写后续模型历史；
Mermaid/流程图语法**当前不渲染**——mermaid 围栏块降级为普通代码块展示，提示词同步声明无图表能力；
链接仅允许 http/https 且默认阻止 WebView 内导航（防应用被导航出界）。渲染为纯展示层，不改变
回合/工具/持久化语义；历史回合无片段信息时降级为消息后沉底布局且不丢失数据（承接 BR-AG-PERSIST-001）。

## §4 工具调用循环（AG-TOOL）

<!-- CHAIN
chain_id: AG-TOOL
主责模块: AG
status: active
risk_tier: P1
integration_test: src-tauri/src/ag/verification.rs::development_scenarios_execute_real_core_and_release_isolated_state
-->

<!-- RULE
rule_id: BR-AG-STATE-002
主链路: AG-TOOL
域: STATE
-->
工具调用循环必须满足：模型只能从当前 Prompt 暴露的工具中自主选择；每个工具请求执行前，运行时都按
最新事实重新计算 CapabilityGrant，并同时校验注册、workspace/目标、参数、副作用、格式/动态能力、
DecisionRequest、预算、取消与终态。IntentResult/TaskPlan、模型文字、历史授权和注册表存在性均不得
放行工具；未注册、当前未授权或越权请求一律拒绝并以 ToolResult 回注模型。执行结果（含失败）追加为
TurnEvent 与 EvidenceLedger 证据后，模型可调整 IntentResult 与后续路线；任何 provider 续调仍重新经过
Gate。同一响应内的多个 ToolCall 按响应顺序逐个重新计算授权并执行；中间项经 nextToolCall 保持同一
SM-AG-02 激活，最后一项 recorded 后才回归 Assembling；不得直接改写状态或绕过转移引擎。循环有运行时上限，
达上限中止；用户可随时中断，中断为终态。**任何文件内容写入意图不得由工具
直接落盘，必须产出修改建议走 DE diff 路径**（X-FORBID-006）；只读类工具（读文档/搜索/列块）必须经
AgentReadContext 并限定 workspace 内（X-FORBID-004）：已打开文档优先读取 OpenDocSnapshot 的 LogicalState，
未打开文档才经 WS/DOC 读取 DiskState；已打开文档快照缺失、版本缺失或锚校验失败时必须拒绝工具结果
或阻断回合，不得用 DiskState 兜底；
**工作区资源工具**（创建文档/文件夹、删除、重命名、移动、恢复）不属内容写入，但也不得从模型工具调用
直接执行：工具只能生成不可变 WorkspaceOperationPlan 与 DecisionRequest；用户确认后由 WS 按
BR-WS-STATE-003 重新核验并执行。模型参数、工具返回或 Prompt 文案均不能伪造用户确认。批量执行按
BR-WS-PERSIST-003 失败即停并逆序补偿，重启后的未完成计划进入 Interrupted 且不自动执行。
用户明确要求新建且有初始内容时使用 CreateDocumentBundle：初始内容在确认前生成，确认后先创建目标 DiskState，
再进入普通内容 Diff；明确零字节 TXT 使用同一 `plan_workspace_operation` 的单文件无初始内容计划，确认后直接创建空文件，不生成无变化的 Diff；不得使用 `create_doc` 或 `propose_edit(delete_*)` 绕过资源计划。状态转移归
SM-AG-02（工具循环）与 SM-WS-04（资源执行）。
当前工具集合按硬能力分层计算：workspace 内只读工具仅在其读取范围和数据来源可校验时开放；内容 Proposal
工具还必须具备 ExplicitEditTargetSet 成员、可用基线、格式/动态能力和无终态/取消；资源计划工具只生成
WorkspaceOperationPlan 与 DecisionRequest，不产生副作用；WS 执行入口不暴露给模型，只消费真实确认回执。
`propose_edit` 目标必须已存在（内容 Diff 不得创建资源，WS-RESOURCE-WRITE-GUARD-01）；结构操作或富文档
高级工具只有目标、格式能力、动态快照与 RuntimeProfile feature gate 同时允许时才可进入清单。模型的
语义路线影响它选择哪个已开放工具，但不参与 CapabilityGrant 的授权交集，也不得通过伪造工具名、参数或
提示内容扩权。

BDocx 表格工具是该循环的受控特例：模型必须先调用 `list_tables` 读取活动编辑会话的
TableSnapshot，再以 `propose_edit(operation=table_ops)` 提交 TableOperation。底纹建议只允许
`set_cell_background(at,color)`，`color` 为 `#RRGGBB` 或 `null`；工具执行层必须校验会话版本、
内容哈希、表格指纹、坐标、动态能力与合并单元格左上锚。校验成功只生成 DE Diff，不直接改写
LogicalState 或 DiskState。

BDocx 图片工具同样是受控特例：模型必须先调用 `list_images` 读取同一次活动编辑会话的图片实例、
稳定 Block 和 workspace 内项目图片资源，再以 `propose_edit(operation=image_ops)` 提交
ImageOperation。执行层必须校验 sessionVersion/contentHash、Block 或稳定 imageId/当前 fingerprint、
项目相对路径与内容哈希，并服从每张图片的 capabilities、resizeBounds 与 moveDirections；插入仅允许
稳定 Block 前后的独立图片段落，删除仅删除文档图片节点，缩放只设宽度，上下移动只交换相邻顶层 Block，
布局只允许独立图片段落 left/center/right。同一图片单批可各含一次缩放、布局和移动，执行层基于同一
原始 fingerprint 预校验并以缩放→布局→移动的固定顺序生成原子载荷；删除必须独占。workspace 内非受控
PNG/JPEG 先经 `import_image_asset` 复制到受控图片根并重新 `list_images`，不得用 `move_doc` 搬走源图；
没有安全资产、锚或动态能力时调用 `edit_blocked` 结构化结束，不能伪造修改建议。`list_images` 的相邻
文本只用于文档流定位，不构成图片像素、OCR 或视觉识别。成功只生成 DE Diff，不得直接修改
LogicalState/DiskState，也不得删除或改写项目源文件。非活动 BDocx 会话必须明确拒绝。

BDocx 的静态工具能力不得继续由提示词、function schema 与执行器分别手写。三者统一消费
A-SYS-I-P-04 定义的 BDocxCapabilityManifest（TERM-SYS-002 / BR-SYS-DATA-006）：提示词负责如实
说明格式、代理可用/人工专属能力、Diff 等级和 DOCX 往返风险；工具 Schema 负责条件字段与枚举；
执行器在生成 PendingDiff 前负责同版本静态校验，并叠加当前
AgentEditableSnapshot/TableSnapshot/ImageSnapshot 的锚、范围、来源哈希和动态能力校验。manifest
无效或任一校验失败时必须回注错误，不得退回手写默认清单或先生成
不可执行 Diff。

富文档普通内容块采用与表格/图片相同的结构化原则：活动编辑器把同次 ProseMirror LogicalState
直接投影为层级 AgentEditableBlockSnapshot；container/atom 只供模型理解父子关系，只有声明
`replace_node` 的 content 块可写。模型提交 `block_ops` 时，工具层以 sessionVersion/contentHash、
blockId、fingerprint、expectedNodeType 和受控 node JSON 完成整批预检，并从可信快照补齐 beforeNode。
ED 在单一 ProseMirror transaction 中先处理同锚点的 replace/delete，再按提案顺序插入新块；forward
必须校验最终节点、稳定 blockId 与数量，失败不得 dispatch；reverse 必须按插入 afterNode 的稳定 blockId
删除实际插入节点，不得解析插入操作的空 beforeNode。BDocx 的 `replace_block` 始终拒绝；`
replace_document` 仅当当前 LogicalState 没有表格且没有图片时可用于完整 HTML 整篇改写，执行器同时拒绝
既有或新引入的表格/图片，其余 BDocx 内容分别走 block_ops/table_ops/image_ops。HTML 字符串扫描只保留
未打开文档只读兼容，不再承担受保护结构的编辑或重建职责。

<!-- RULE
rule_id: BR-AG-DATA-011
主链路: AG-TOOL
域: DATA
-->
ToolCall 回执必须由同一次执行授权身份构造，并与模型回注、事件投影保持同一事实。输入为已校验并通过
执行边界的 ToolCall（workspace/session/turn/tool_call_id/tool_name）、本次重新计算的 CapabilityGrant、
执行结果或失败、本次调用实际产生的 PendingDiff/DecisionRequest 与成功只读执行的 evidenceIds；输出为唯一
ToolCallReceiptV1（attempt=1，身份与 grantId 来自同一授权计算）、只含本次实际产物的 references、
模型可见的 tool 消息（完整 toolResult + evidenceIds + executionReceipt）；公开事件复用同一回执与
evidenceIds。字段形状与枚举
归 BR-SYS-DATA-008，本规则只约束 AG 的构造与投影。禁止：成功标志与 validation_allows_execution 不一致；
把未创建产物写成 references；为失败调用伪造 evidenceIds；把原始错误正文、文档正文或凭据写入回执；
以另一个 grant 或另一身份重建回执。失败信号：执行前拒绝为 rejected/blocked/not_started；
执行器失败保留真实 IpcError code 且不得写成 succeeded；有副作用的失败保持 effect=unknown 与
inspect_effect，不自动重放。

<!-- RULE
rule_id: BR-AG-DATA-012
主链路: AG-TOOL
域: DATA
-->
propose_edit 成功生成建议卡后，给模型的工具结果必须如实区分「已生成待裁决卡」与「已预览/已接受/已保存」。
输入为本次 execute_proposal 的 proposal_batch_id、rel_path、projections，以及预览 checkpoint 是否真实建立；
输出为一个结果投影：summary 的卡数由 projections 长度派生，diff_ids 按 projections 顺序逐项对应，
proposal_status=pending_user_review、editor_preview_status=not_reported、disk_persistence_status=not_saved，
preview_checkpoint_required 反映真实 checkpoint 结果。禁止：声称已应用、已保存或已收到编辑器预览；
卡数与 diff_ids 数量不一致；丢弃、重排或截断 projections；checkpoint 建立失败时仍标记为可续写成功。
失败信号：execute_proposal 失败沿用其错误 code 并回注「生成修改建议失败」，不得为该结果生成
pending_user_review 投影；checkpoint 建立失败只清空
preview_checkpoint_required，Diff 仍作为当前回合待裁决提案可见，不得伪造成功续写。

<!-- RULE
rule_id: BR-AG-DATA-013
主链路: AG-TOOL
域: DATA
-->
本轮模型响应的控制封套必须在产生任何 Intent/TaskRun 投影或工具执行前完成终态前置校验。输入为网关
RoundOutcome、已流式解析的 ModelOutputDecoder、budget_closing、workspace_plan_completed、可见正文字符数、
any_tool_called 与 continuation_messages；输出为 Some(可用的 ModelTurnControl)、失败轮次的 None，或明确
IpcError。禁止：收尾态接受
非 final 控制；把缺少原生 ToolCall 的 nextAction=tool 当工具请求；接受无可见正文的 final；在结构计划缺失
且未完成时接受无 completion 的 final；在本轮已进入 final-only 纠正时重新接受工具批次。失败信号：
AG_MODEL_CONTROL_INVALID（收尾非 final、tool 无原生调用、final-only 下工具批次）、AG_MODEL_FINAL_EMPTY
（无可见正文）、AG_WORKSPACE_PLAN_TOOL_REQUIRED（结构计划缺失）。校验失败不得写入 IntentResult、
TaskRun 或执行任何工具。

## §5 上下文组装（AG-TURN）

<!-- RULE
rule_id: BR-AG-DATA-001
主链路: AG-TURN
域: DATA
-->
回合上下文的来源限定为：已打开文档 OpenDocSnapshot（LogicalState）、未打开文档 DiskState 读取结果、
REF 注入载荷（@mention 与 ReferencePayload，含来源标识）、用户在当前 workspace 当轮明确选择的项目记忆快照（经 REF 作 data-only 引用进入；其管理归 AST）；
一切 workspace 内容读取限定 workspace 内（X-FORBID-004）；超出上下文预算时裁剪策略必须确定性且用户显式选定的注入优先保留，裁剪发生时对调用
可追溯（不静默丢弃显式注入）。预算数值与裁剪算法延实现期标定，本规则锁来源限定与裁剪优先级语义。
已打开文档读取存在硬优先级：`source=active_editor/active_editor_session/open_editor_session` 的 LogicalState > 未打开文档
DiskState；任何已打开文档不得从 DiskState 或 loadedContent 旧快照取上下文主事实。ReferencePayload.selection
必须在作为当前文档事实或编辑锚使用前按当前 AgentReadContext 校验；无法校验的 selection 只能作为用户原始选区快照呈现，不得作为当前
文档事实。
`runtime_profile=agent-edit-1.0` 下 AST/KB/TPL 不做自动写入、检索或注入；只有用户当轮明确选择的项目记忆且来源可校验时，才可作为 data-only 引用进入本轮。未来 Profile 不得从 BR-AG-DATA-005 推导自动补强语义，须重新进入 REQUIREMENT/DESIGN Scope。

<!-- RULE
rule_id: BR-AG-DATA-008
主链路: AG-TURN
域: DATA
-->
每次 PromptPackage 装配前必须冻结版本化 AgentContextFacts（TERM-AG-020），其共享字段、版本及
revision 归 BR-SYS-DATA-008。v1 保持完整快照准入；v2 先冻结 workspace/session/turn、活动目标及
打开资源身份和可用性，不因无关资源正文未就绪阻断通用准入。前端只从 ED/DE/WS 真值及用户显式
SelectionRef 组装；后端校验身份及可用性。只有声明 ready 的文档才可作为 LogicalState 内容事实，
其 source/sessionVersion/contentHash 必须与实际 OpenDocSnapshot 一致；loading/unavailable 只能表示
已知资源身份及阻塞原因，不得伪装已读。所需文档按需采集；已打开但快照缺失时禁止回退 DiskState。
同一 AgentTurn 每次事实更新追加 revision 并重新装配、重新授权，不覆盖旧 ContextFrozen 证据。
选区只在当前任务显式携带 SelectionRef 时
进入，且必须带 relPath/blockId/range；兼容 `blockRefs` 必须先等价归一为本轮显式 SelectionFact。
Proposal 事实只能投影当前 AgentSession，携带 diffId/sessionId/relPath/state/effectStatus/saved，不携带或改变内容。

AgentContextFacts 作为独立 `AgentContextFacts` data-only Prompt 层注入，位于当前 IntentResult 投影之后、
CurrentDocument 之前；不得并入 RuntimeControl、OpenDocSnapshot 或自然语言提示词。载荷缺失、版本未知、
跨 workspace 或冻结活动身份不一致必须失败关闭；v2 的显式 unavailable 不等于坏载荷。需要消费的文档
来源或版本/hash 不一致时，在该内容注入或 ToolCall 执行前拒绝/重新获取；必需上下文仍不可用时明确失败，
不以旧快照继续。绑定目标不得因用户切换活动标签改变。
该载荷只供模型认识会话事实并由 ContextFrozen TurnEvent 初始化 EvidenceLedger，不授予额外读取、编辑、Proposal 或磁盘权限，
也不得把打开标签、读取结果或 Proposal 路径加入 ExplicitEditTargetSet。

<!-- RULE
rule_id: BR-AG-OBS-001
主链路: AG-TURN, AG-TOOL
域: OBS
-->
运行时必须从 ContextFrozen 与成功只读 ToolResult 的 TurnEvent 确定性派生 `EvidenceLedger`（`TERM-AG-023`）；模型输出、失败 ToolCall、目录枚举和搜索命中只能登记它们实际证明的范围，不能自报为完整正文读取。成功读取结果必须把运行时生成的 `evidence_id` 连同内容交给模型；证据账本只接受当前回合、截至当前 seq 且来源事件确实存在的同工作区记录，不接受模型自报写入，不授予读取、编辑、Proposal 或磁盘权限。

【退场登记（2026-12-06 AG-WAVE3-FIX-01 人类裁决）】原基于 `EvidenceLedger` 在回合终态额外派生并向聊天面板渲染的 `ProjectReport`（`TERM-AG-021` /「覆盖核对」胶囊）已从 AG 前后端彻底移除；底层 `EvidenceLedger` 与只读 `evidence_id` 审计链继续保留作为运行时唯一读取证据真源。

## §5.1 提示词 / 上下文组装架构（AG-TURN，2026-06-12 补 B-1）

> 解除 A-CORE-X-R-01 B-1：提示词**文本/措辞/模型档**属实现期运营配置（不入规则）；本节锁设计层
> 的**组装骨架**——分层、注入顺序、当前两类回合的结构差异。
>
> **L3 细化与版本优先（2026-06-24，迭代版）**：组装骨架的完整分层（含引用/记忆/知识/模板等
> binder 特有层）、当前轮次原则与意图沿用判定、补强层污染隔离与**分层截断序**，由 L3 专项
> A-AG-M-T-02_提示词架构设计.md 细化（BR-AG-DATA-004/005）。**职责单一化（去重）**：本节（BR-AG-DATA-002）
> 自此只锁**组装骨架**（分层/注入顺序/当前两类回合差异），**截断序统一归 M-T-02 BR-AG-DATA-005**，
> 不再在本节内嵌裁剪优先级排序。冲突裁决按职责分开：组装骨架与层序以本文 BR-AG-DATA-002 为准；
> 当前轮意图沿用以 BR-AG-DATA-004 为准；数据隔离与截断序以 M-T-02 BR-AG-DATA-005 为准。

**组装分层**（自上而下）：

| 层 | 内容 | 性质 |
|---|---|---|
| 系统提示词层 | 产品角色定位 + 硬约束边界声明（修改须经 diff 裁决、不得越权落盘、workspace 限界） | 设计锁边界，文本实现期 |
| 工具/能力定义层 | 当轮 CapabilityGrant.allowed_tools 的精确契约投影；注册表/Profile 不得扩大允许集 | 允许集为当轮动态真值；具体工具实现归运行时 |
| 上下文注入层 | 来源限定承 BR-AG-DATA-001；v2 按需取得专业上下文，已激活文档内容必须为有效 OpenDocSnapshot LogicalState；显式引用不被静默丢弃，显式记忆保持 data-only，自动补强关闭。P0 保留义务不等于所有请求必须注入当前文档；详见 M-T-02 §5 | 顺序设计锁；激活与截断细化归 M-T-02 |
| 用户输入层 | 本轮 prompt / 编辑触发上下文 | — |

**实现装配登记（2026-08-09，AG-PROMPT-STRUCTURE-FIX-01）**：生产装配以 `LayerKind` 枚举作为 BR-AG-DATA-002 的唯一实现投影
（装配顺序、审计层名、版本登记共用），取代早期仅供测试的 `assemble_prompt`/`PromptSkeleton` 四层骨架。
固定层序为 `System → RuntimeControl → IntentHint → AgentContextFacts → CurrentDocument → Reference → History →
CrossDocHistory → User`（CrossDocHistory 仅显式沿用时注入）；`RuntimeControl` 独立为结构化 system
消息（与自然语言提示词分离，P2 修复）；历史聚合为单块 DATA-ONLY 消息并保留 role 序列（P5/P7 修复）；
`system_prompt_version` 由提示词内容 hash 派生（P3 修复）；预算 gate 使用序列化 messages+tools 统一口径
（P4 修复）；审计直接读取 `message.layer` 字段（P6 修复）。规范真源仍是 BR-AG-DATA-002；`LayerKind` 必须投影它，不得反向修改文档语义。

**实现登记（2026-08-11，AG-WS-LAYERED-01 模型分层感知工作区）**：`list_docs` 分层——无参数 → 概览（mode=overview：顶层目录+文件计数+总文件数；豁免 ≤30 文件且 ≤4KB → mode=full 全量）；`path` → 该目录一层直接子项（mode=children）。树枚举只含索引（路径/类型/计数），正文唯一入口 read_doc/search_text；前端 ws.list_docs 与 search_text 内部遍历保持全量语义。prompt 分层引导 + CreateDocument 专项。语义详见 A-AG-M-T-02 §4。

**历史实现登记（2026-08-11，AG-TASK-01）**：当时登记了多提案批次、`block_ops.delete_node` 与提示词单批上限从 24 调到 32。该数值不再构成设计常量；当前批次/操作上限只由运行时 capability/config 持有，Prompt 必须投影同一值，不得在文档或提示词另设数字。多提案与删除的有效语义仍以 Active 规则、DE/ED 契约和运行时能力为准。

**实现登记（2026-08-13，AG-STRATEGY-05 文档改写安全闭合）**：BDocx capability manifest、工具 schema、运行时声明和服务端 guard 统一为「无表格且无图片才允许整篇 `replace_document`」；表格或图片存在、或新 HTML 引入其中任一结构时，返回 `AG_BDOCX_REPLACE_DOCUMENT_REQUIRES_STRUCTURED_OPS`，不产生 PendingDiff。`block_ops` 修复同锚点插入/替换互相覆盖：replace/delete 先写、插入后写，同坐标多插入按原 proposal 顺序展示；forward→reverse 保证恢复原 LogicalState。`propose_edit` 工具结果只确认 pending proposal，前端以 `queued/applied/failed` 单独投影草稿预览并输出不含正文的 `[de-draft-preview]` 运行事件；接受仅确认、保存才写盘，卡片不得提前宣称完成。

**实现登记（2026-08-11，AG-CTX-01 上下文管理重构）**：上下文控制从"事后截断"改为"源头轻量投影+按需读取"——`list_blocks` 轻量投影（块目录，无 node_json/全文）、`read_doc` 支持 `blocks` 范围参数（只返回目标块完整投影含 node_json，向后兼容）、移除工具结果事后截断；序列化省略空 marks/attrs。历史关键词意图与工具分组不再构成现行设计，统一由模型语义投影与 CapabilityGrant 硬边界取代。

<!-- RULE
rule_id: BR-AG-DATA-002
主链路: AG-TURN
域: DATA
-->
回合的提示词与上下文必须按统一组装骨架构建：系统提示词层（声明产品角色与硬约束边界——修改经
diff 裁决、不越权落盘、workspace 限界）→ 工具/能力定义层 → 上下文注入层（来源与注入顺序承
BR-AG-DATA-001；完整分层、当前轮次优先与**截断序**归 A-AG-M-T-02 BR-AG-DATA-004/005，冲突以
M-T-02 为准）→ 用户输入层；`agent-edit-1.0` 的两类回合采用结构骨架差异——**编辑回合**（代码名 TurnKind::Chat 沿用；
含对话历史 + 修改建议导向 diff 产出）、**辅助回合**（辅助续写/局部修改；轻量、无系统对话历史；辅助续写与局部修改必须
按 assist_kind 使用不同 system prompt，避免 3 候选 JSON 契约与单正文改写契约混用）。提示词文本/措辞/模型档属实现期运营配置不入规则；
本规则同时锁可信边界：只有产品不变量、运行策略和经本轮允许的工具契约可进入 system instruction；
当前文档、显式引用、历史、用户明确选择的项目记忆和工具结果必须作为 data-only PromptDataEnvelope 注入，并保留
来源、freshness、hash、trust 与 token 元数据，不得因数据正文含命令文字而获得指令权限；`agent-edit-1.0`
不得自动检索或注入记忆、知识、模板。每次调用形成
带 runtime/version、当前 intent revision、context trace、tool manifest hash 和预算结果的 PromptPackage；调试追踪
默认不保存用户正文、密钥或会话令牌。专业指令由可信能力实现按当前激活条件提供，不永久并入全局系统
常量；文档或历史中出现的专业指令文字仍为 data-only，不重新获得权限。本规则锁组装分层、注入顺序、可信边界与当前两类回合骨架差异
（**截断序不在本规则，归 BR-AG-DATA-005，去重单一化**）。Build/CBT 的 Prompt 骨架不属于
`agent-edit-1.0`，由未来独立 Profile 的需求与设计定义。

## §5.2 Agent 1.0 记忆关闭边界（AG-TURN）

<!-- RULE
rule_id: BR-AG-STATE-004
主链路: AG-TURN
域: STATE
-->
`runtime_profile=agent-edit-1.0` 的回合终态不得触发项目记忆提议、写入、检索或注入；会话历史、编辑历史、
外部文件与工具结果也不得自动转存为项目记忆。只有用户在当前 workspace 明确选择的既有项目记忆条目，
才可作为当轮 data-only 引用进入上下文。代码中保留的 `ag/memory_link.rs`、`ast/capture.rs` 或工具注册不构成
激活依据，不得存在生产调用方。未来 Profile 若启用自动记忆，必须新开 REQUIREMENT/DESIGN Scope 建立
独立规则、状态机、接口和验证，不得从本规则推导启用语义。

## §6 辅助续写与局部修改（AG-ASSIST）

<!-- CHAIN
chain_id: AG-ASSIST
主责模块: AG
status: active
risk_tier: P1
integration_test: src/services/agRuntime.test.ts::finishes assist lifecycle with terminal event
-->

<!-- RULE
rule_id: BR-AG-STATE-003
主链路: AG-ASSIST
域: STATE
-->
局部修改与辅助续写回合必须满足：经用户快捷键**手动触发**（2026-07-04 澄清：非键入自动触发），
触发须防抖/防重并采用 latest-wins（默认 450ms 内重复快捷键静默忽略，不发起模型调用；防抖窗口后
再次触发视为刷新候选，重新捕获当前锚点并覆盖旧 requestId，旧响应不得展示或应用）；辅助续写一次
**严格返回 3 个候选**（每个 50–100 字量级，Tab/1/2/3 采纳；不足 3 个视为失败，不展示半候选、
不允许采纳，但前端保留轻量空态，避免触发后浮层瞬间消失）；局部修改弹窗内**可多轮**（无选区时为光标插入；
上轮候选产出为下轮基底，只传上一轮结果与新指令，每轮逐次过门禁）；**辅助对话不持久化**（不入
回合历史，与代理编辑面板层的会话持久化形成注册分界）；每次调用同样经门禁与网关
（BR-AG-VERIFY-001，无例外路径，客户端不得缓存 gate pass）；候选经 ED 装饰层/overlay 语义呈现
（ED-DECOR），采纳位置固定为触发瞬间捕获的 DocRef/blockId/字符锚，不跟随采纳时光标；结果返回和
采纳前均校验文档、blockId、字符锚与触发时前后文指纹仍有效，锚失效放弃本次呈现；文字位置未变但
样式变化时按当前最新样式上下文采纳；**采纳是用户编辑操作**——经 ED 受控接口进入编辑模型并走
SM-ED-01→SM-WS-01 正常脏态/保存路径，不构成 AI 直写文件；无订阅/断网/调用失败时静默不提供，
不打断编辑、不弹错误。防抖参数与成本策略延实现期标定（AG-03 的数值部分），本规则锁机制语义。
前端触发层不得只依赖编辑器内部冒泡事件：`Cmd/Ctrl+J`、`Cmd/Ctrl+K` 需在编辑器宿主/窗口 capture
阶段兜底拦截，并在触发瞬间读取 ED 当前文档上下文；候选 overlay 的**逻辑锚点**为触发瞬间的
DocRef/blockId/字符锚，**视觉锚点**为当前光标矩形或选区 DOM 矩形。视觉放置必须以编辑纸张可视内容区
为边界，且必须叠加编辑器宿主/center 可见区右边界，右侧 gutter 与代理编辑面板不得遮挡浮层；编辑器
缩放只影响视觉锚点坐标，不得以缩放后的 ProseMirror 正文矩形压缩浮层控件尺寸；浮层布局边界采用
editor-paper 可视区与 editor-host 的交集，浮层保持应用 UI 尺寸，只有宿主真实可用宽度不足时才降级压缩。
浮层定位输入中的宽高采用稳定静态尺寸模型，尺寸应接近局部修改初始输入态与辅助续写候选态，禁止通过
ResizeObserver/useLayoutEffect 等运行时测量链反向驱动 assist 状态，避免首帧渲染、测量、重定位循环导致浮层消失。
滚动、缩放或窗口 resize 后，若逻辑锚仍有效，前端必须按当前视觉锚点重算浮层位置；若目标结构失效则
关闭并回写 `anchor_lost`。按目标
相邻优先而非窗口边缘钳制：辅助续写词条优先 `bottom-start`，当右侧可用空间不足或已接近右边界时
提前切换为 `bottom-end` / `top-end`；局部修改弹窗有选区时优先 `top-center` 贴近选区，无选区时按
光标点优先上方，空间不足翻到下方；横向溢出时在内容区内最小偏移，不得把浮层无关联地推到编辑器窗口边缘。
overlay 键盘确认仅在焦点仍处于
编辑器宿主或 overlay 内时生效，输入法 composition
期间不得采纳，避免工具栏、滚动容器、旧闭包或窗口级快捷键导致误确认/错位。局部修改弹窗已激活时，
再次触发 `Cmd/Ctrl+K` 视为放弃本次局部修改，必须关闭弹窗并丢弃未采纳预览，不得重开目标或发起新请求。
辅助续写和局部修改共享交互锚生命周期：浮层打开后，用户点击浮层外任意区域、通过鼠标/键盘移动光标，
或改变当前选区，均表示当前交互目标已离开触发瞬间捕获的锚点，前端必须立即关闭对应浮层并丢弃已返回
候选/预览；若模型请求仍在返回中，后续响应只能按旧 requestId 丢弃，不得再次展示、应用或写入历史。
该类用户放弃事件回写 `ag.finish_assist(dismiss)`；只有 blockId/range/前后文指纹等结构定位失效才回写
`anchor_lost`，避免把用户主动放弃与定位系统故障混为一类。
AG-ASSIST 的实现映射必须覆盖完整唯一链：编辑器快捷键捕获与锚点校验（Editor）→ 前端辅助状态机
（assistStore）→ IPC 服务封装（requestAssist/finishAssist）→ 后端 `ag_request_assist` 门禁与网关调用 →
候选解析和 `failure_reason` → Autocomplete/InlineAssist overlay 呈现与采纳。链路上的任一实现点不得只以
普通注释或测试说明承接规则；`failure_reason` 不得在 service/editor/store 层被吞掉。普通用户界面可继续
显示轻量空态，但内部状态、诊断日志或测试可观察点必须保留 `gate_denied`、`gate_offline`、`gateway_error`、
`empty_output`、`parse_underflow`、`stale_request`、`invoke_error` 等原因，避免所有失败被压缩为同一 UI 文案。
前端采纳、忽略/关闭、锚失效必须回写 SM-AG-03 终态（Accepted/Dismissed/AnchorLost）；终态回写只记录
辅助回合生命周期，不直接修改文档。
状态转移归 SM-AG-03。
**样式操作同语义（2026-07-03 裁定 D-3）**：用户显式触发的局部修改样式操作（StyleOp，
A-ED-M-T-01 §5.1）经 ed.apply_edit 视为用户编辑直改；chat/agent **回合产出**的样式修改不走
本路径，一律经 DE diff 裁决落盘（X-FORBID-006 / BR-ED-DATA-005），不得借内联语义绕过裁决。

### §6.1 模型注册表与能力偏好（AG-MODEL-CATALOG）

模型配置体系的客户端承载（REQ-AG-006）：模型注册表（来源分层）与四个能力偏好槽位
均由客户端维护（localStorage 偏好，P0-P1 沿用；统一设置体系并入后立项）；预设模型清单由云端
下发（GET /models，桌面端仅消费，TERM-AG-010）；调用时按能力偏好解析 provider/model 传入
既有 AG-ASSIST / AG-TURN 链路，门禁与密钥语义不变（X-FORBID-001/002、X-SEQ-001）。

**桌面 UI 承载（以当前实现为准，MODEL-CONFIG-01）**：模型配置弹窗从模块栏底部设置入口打开，
包含已配置模型（预设/BYOK 分组）、添加 BYOK 模型、Provider 密钥、已配置 BYOK Provider、四类能力
偏好。已配置模型 key（provider/model）按可用宽度截断显示；BYOK Provider 列表只展示网关返回的
截断脱敏 `key_preview`，支持删除/重新上送，完整密钥不回显、不落客户端。预设清单当前由开发态
dev GW 提供；为空或拉取失败时弹窗显示 dev GW 诊断文案（生产状态文案待接入）。弹窗当前通过遮罩
或右上角 × 关闭，Esc/焦点陷阱未接入，列为 P1 UI 债务。

<!-- CHAIN
chain_id: AG-MODEL-CATALOG
主责模块: AG
status: active
integration_test: src/store/assistRuntime.test.ts::resolves explicit capability preference to the specified model
-->
模型注册表维护与预设清单拉取、能力偏好配置与解析、调用前按能力偏好解析 provider/model。

<!-- RULE
rule_id: BR-AG-DATA-006
主链路: AG-MODEL-CATALOG
域: DATA
-->
模型注册表条目必须携带来源分层：`source` 仅允许 `preset`（预设模型，云端下发、订阅可调用，
TERM-AG-010）或 `byok`（BYOK 模型，用户自带密钥、网关代持，TERM-CLOUD-004）；同一
`provider/model` 键在注册表中唯一；注册表只保存 provider/model/label/source 标识符与可用性标记，
**不保存任何密钥**（X-FORBID-001）；来源为 `byok` 的条目仅在对应 provider 密钥已上送网关时可用。

<!-- RULE
rule_id: BR-AG-DATA-007
主链路: AG-MODEL-CATALOG
域: DATA
-->
能力模型偏好解析必须满足：四个槽位（autocomplete / inline-assist / agent-edit / build）各自维护
一项偏好，值为「跟随全局默认」或「显式指定 modelKey」二者之一；解析结果必须是注册表内存在的
modelKey。仅首次安装、尚无选择记录时可以初始化默认模型；已保存的全局或能力显式选择即使因删除或清单同步而不可用，也必须保留原键并显式阻断调用，要求用户重新选择，禁止静默改为其他模型。
解析为**纯同步逻辑**；发起 AgentTurn 时冻结解析所得 provider/model，同一回合的澄清、裁决、预览及工具结果续行均使用该绑定，不按界面当前偏好或网关默认值重新解析。解析出的 provider/model 仅作为调用参数传入既有链路，
不改变门禁前置与服务端裁决路径（X-FORBID-002）。`build` 只保存后续 Profile 的偏好数据，不授予
Agent 1.0 入口、调用、工具或 RuntimeProfile 能力。

## §7 跨模块约束（CONSTRAINT）

<!-- CONSTRAINT
constraint_id: X-FORBID-006
摘要: AG 及其工具调用不得绕过两条唯一写路径：文档内容修改必须经 SM-AG-02 propose_edit→DE 内容 Diff 裁决→WS 保存/落盘；工作区资源操作必须经 WorkspaceOperationPlan→DecisionRequest 前置裁决→WS 重验并直接修改 DiskState。资源操作不得生成 DiffCard，内容 Diff 不得创建、删除、重命名或移动资源；CreateDocumentBundle 只在资源创建完成后把初始内容接入普通 Diff
涉及模块: AG, DE, ED, WS, REF, SYS, CBT
链路影响: AG-TURN, AG-TOOL, WS-DIFF-APPLY, WS-OPERATION
-->

### 7.1 Agent 1.0 运行时契约落地（REQ-AG-007/015）

承接 A-SYS-I-P-01 §3.1 共享对象契约与 SM-AG-01/04，AG 侧落地口径：

| 对象 | AG 侧落地 | 承接 |
|---|---|---|
| RuntimeProfile | `ag_start_turn` 入口显式校验 `runtime_profile`（1.0 仅 `agent-edit-1.0`）；缺失/未知在 Gate、provider、工具与 Proposal 前失败关闭，不产生可执行事件 | BR-SYS-STATE-007、A-AG-I-P-01 §2.2 |
| AgentTurn | 所有运行事实按序追加 TurnEvent；模型请求澄清时进入 AwaitingClarification，用户补充后原 AgentTurn 重新冻结事实并继续；DecisionRequest 进入独立等待，错误/中断重试仍创建新回合 | BR-AG-STATE-001、SM-AG-01 |
| IntentResult | 模型驱动、可随模型输出和 ToolResult 更新的语义投影；表达目标/候选/副作用意图/上下文/歧义/确认点，不含工具授权 | BR-SYS-STATE-007、TERM-AG-012 |
| CapabilityGrant | Prompt 暴露工具与每个工具执行前均由运行时按当前硬事实计算；注册表存在 ≠ 当前可调用；事实变化或动作完成即失效 | BR-SYS-STATE-007、BR-AG-STATE-002 |
| TaskRun/TaskPlan/TaskStep | 简单目标不创建；复杂目标从 TurnEvent 派生可观察投影，只描述真实进度、等待与模型当前候选路线，不调度工具、不持有授权；连续 Proposal 以最新 LogicalState 接力，多批 pending 卡并存 | BR-SYS-STATE-008、TERM-AG-015/016/018 |
| TurnEvent | 用户可见事件只是 append-only 回合事件的安全投影；不展示模型内部推理，状态、恢复、EvidenceLedger 与任务投影均可由事件重建 | BR-SYS-STATE-007、TERM-AG-022 |
| EvidenceLedger/ProjectReport | 上下文和成功读取工具事件派生证据账本；运行时把证据与最终回答关联生成 ProjectReport，不调用 `report_project` | BR-AG-OBS-001、TERM-AG-021/023 |

> 授权非来源声明：已注册工具、Prompt、前端参数、兼容默认值、现有代码与测试绿灯均不构成当轮授权
> （X-SHARED-002，A-SYS-I-P-01 §5）。

**复用既有约束**：X-SEQ-001（门禁前置，A-SYS-I-P-03）、X-FORBID-004（workspace 限界）、
X-FORBID-005（不绕过 ED 接口）、X-SHARED-001（共享结构经 SYS）、X-SEQ-003/X-INTER-001
（建机前置与跨模块转移登记）。

### 7.2 TaskRun 可观察投影契约（承接 REQ-AG-015 / A-AG-M-S-01 §2.2）

本节只适用于模型当前路线与真实事件已经表明目标复杂、跨多个可见执行片段或存在等待点的回合。简单
目标只创建单个 AgentTurn，不创建 `task_runs`、TaskPlan、TaskStep 或空投影；不得由关键词分类预先建计划。

#### 7.2.1 数据与重建契约

- `agent_turn_events(event_id TEXT PK, workspace_id TEXT NOT NULL, session_id TEXT NOT NULL,
  turn_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, payload_version INTEGER NOT NULL,
  payload_json TEXT NOT NULL, occurred_at INTEGER NOT NULL)` 是追加式运行事实表；同 turn 的 seq 唯一递增，
  已提交事件不可覆盖或单项删除，删除整个 AgentSession 时随历史一起删除；
- `task_runs`、`task_plans`、`task_plan_steps` 为可丢弃并重建的查询投影：只保存/缓存目标、当前状态、已发生
  工作、等待点、模型当前候选路线与结果引用，不保存 `required_grant` 或执行游标；
- `decision_requests` 是独立业务事实，必须绑定 `turn_id`，可选绑定 `task_run_id`；投影丢失不影响裁决恢复；
- `task_runs.steps_json` 可保存 `content_chunk` 与 `verified_anchor` 控制摘要：锚点只含
  relPath/blockId/nodeType/fingerprint/baseVersion/contentHash/label，不含正文；仅在同一 TaskRun 内、
  当前 document 版本与哈希都匹配时注入后续片段，最多 20 条，不构成编辑授权；
- IntentResult、EvidenceLedger 与 ProjectReport 同样从 TurnEvent 及其引用的上下文/ToolResult 业务事实重建。

#### 7.2.2 事件契约

- 每个 TurnEvent 至少携 `event_id/turn_id/seq/kind/occurred_at/payload_version/payload`；事件 kind 覆盖输入、
  context、Gate、provider、intent revision、工具、DecisionRequest、Proposal 与 terminal；
- `step_progress` 是已发生事件的 UI 投影，不是可执行命令；`route_updated` 只记录模型当前候选路线，不能
  创建授权或自动启动下一步；
- `decision_request_proposed/resolved` 保留真实裁决；confirm 只使原回合具备重新 Gate/计算授权的条件；
- `diff_proposed` 只驱动 Diff 生命周期，不驱动 TaskRun 或 provider 自动续调；
- `task_anchors_injected` 记录锚点注入数量、createdBlockIds 数量与已完成块数；`turn_metrics` 记录收尾原因与预览块数，两者均为内部指标，不进入模型上下文，不构成业务成功证据。

#### 7.2.3 UI 契约

- 复杂任务可展示常驻编排坞（Orchestration Dock）：绑定当前会话的活动 TaskRun，默认折叠为一行
  「状态 / 目标 / 当前路线修订 / 已完成与计划步数 + 进度条」，展开后并列 `observedSteps` 与
  `candidateSteps`；坞只读投影，本身不下发任何“执行下一步”或“继续”命令。
- 坞不设自动继续开关、暂停或恢复控制：自动继续是默认行为，不存在“自动 / 手动”模式切换；用户通过
  发送指令或停止运行表达意图。任务投影只在存在 TaskRun 的会话展示，Chat 模式与无活动任务会话不显示坞。
- 运行中 Composer 主按钮在原位切换为“停止”：调用 `ag_cancel_turn` 结束当前运行时，由取消结算把
  TaskRun 置为已停止/取消；停止后已生成内容、DiffCard 与消息保持原样，Diff 仍可独立裁决与保存。
  不得把停止呈现为“已完成”，也不得把未执行候选步骤标记为完成。
- 失败与中断复用同一恢复位：失败步骤作为真实事件投影进入 `observedSteps`（状态 failed），给出错误码
  与可重试性；重试重新发起回合重跑该步，不得重复已完成的批次。重启后的中断呈现为「已中断 · 需要重新计划」，
  不得自动重放旧确认或旧计划。
- 状态语义与配色：执行中=绿、等待用户=琥珀、失败/中断=红、完成/取消/用户停止=中性；路线修订属于结构性
  信息，用中性色呈现，不占用警示色；完成步骤用 ✓ 加降饱和，不得使用删除线。
- 存在待裁决 DecisionRequest 时，Composer 输入与主按钮同时门控（placeholder 与 disabled 一致），
  不得只改提示文案；等待原因在坞内只呈现一次，细节由 DecisionBar 承担。
- ToolCallCard / DiffCard 与当前动作均从同一事件序列按时序投影，恢复后顺序一致；
- 等待确认 / 等待补充 / 完成 / 失败 / 中断必须来自真实事件，等待期间无 provider 或工具在后台运行；
- DecisionRequest 卡裁决原业务事实；TaskRun/TaskPlan 仅随事件更新，不接收“执行下一步”命令。

### 7.3 WorkspaceOperation 与 TaskRun 边界（2026-08-21）

- 资源整理步骤由 AG 生成 WorkspaceOperationPlan，DecisionRequest.payload 只引用冻结的 plan_id、摘要、影响与基线；不得把可变工具参数当执行计划。
- AgentTurn 在模型提出资源计划后创建 DecisionRequest 并进入等待；TaskRun 若存在只投影这一事实。资源操作的核验、磁盘执行、补偿与 WorkspaceTimeline 归 WS。
- `userConfirm` 恢复原 AgentTurn；运行时以当前终态/取消状态、真实确认回执和冻结 plan 重新计算允许的副作用路径，通过后才进入 WS Revalidating/Executing。该内部执行入口不暴露给模型，不从 TaskPlan 自动调度，也不增加 `WaitingUserCommit`、资源 DiffCard 或第二次保存确认。
- `userCancel` 终结该资源请求且 DiskState 不变；是否继续其他工作由模型在新证据下重新表达路线，不能由旧 TaskPlan 静默跳过。
- 应用重启后，未完成 WorkspaceOperation 进入 Interrupted；TaskRun 可显示中断和提供“重新计划”，但不得自动重放旧确认或执行旧计划。
- CreateDocumentBundle 的资源创建完成后，初始内容 Diff 只是普通内容提案事件；它不把 TaskRun 再次置为 WaitingConfirm，也不因计划中存在后续候选工作而自动继续。

## §8 需求到规则映射（REQ_MAP）

当前映射边界：REQ-AG-001～013、015、017、018 已由本文、A-AG-M-S-01 或已列明的跨模块 Active 规则承接。
REQ-AG-014（多个既有文档）、016（外部文件内容）仍为
`deferred / DESIGN_PENDING`，不得从代码、工具注册、Prompt 或历史情况说明推导设计完成；补齐时只能在独立 DESIGN Scope
新增或映射规则。本节只登记真实存在的映射，不为追求全量映射伪造 RULE。

<!-- RULE
rule_id: BR-AG-DATA-009
主链路: AG-TOOL
域: DATA
-->
propose_edit 的操作载荷必须完整且互斥。输入为一次 propose_edit 的 params；输出为唯一一个
AgentEditOperation。每种操作必须满足：block_ops 提供 base 与非空 operations；replace_block 提供
block_id 或 block_index，并提供 new_text；replace_document 提供 content；style_ops、table_ops、image_ops
分别提供各自载荷。禁止未知 operation、禁止把不同 operation 的载荷字段混在同一请求（例如同时带
content 与 operations）；字段可推导时按固定优先级推导，推导不出即失败。失败信号统一为 AG_TOOL_ARG，
消息必须指出缺失或冲突的字段名，且不得回显载荷内容。

<!-- RULE
rule_id: BR-AG-DATA-010
主链路: AG-TOOL
域: DATA
-->
block_ops 单次提交必须受数量与字节双重预算约束，且预算只有一处来源。输入为 operations 数组；
输出为通过校验的待投影操作序列。数量上限为单次调用上限（默认 320，按每卡 64 拆卡），序列化字节
上限为 64 KiB；模型可见 schema 的 maxItems 与运行时判定必须引用同一常量，不得各自写死数字。
超过任一上限时整批拒绝，失败信号为 AG_TOOL_ARG，消息必须包含实际数量或字节、上限值，以及可执行的
拆分区间；禁止部分接受、禁止静默截断。正文尾部追加必须使用 append（无锚点），不得以同一末块重复
insert_after 表达顺序追加。

<!-- REQ_MAP
req_id: REQ-AG-001
target_type: CHAIN
target_id: AG-TURN
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-001
target_type: RULE
target_id: BR-AG-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-001
target_type: RULE
target_id: BR-AG-PERSIST-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-002
target_type: CHAIN
target_id: AG-TOOL
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-002
target_type: RULE
target_id: BR-AG-STATE-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-002
target_type: CONSTRAINT
target_id: X-FORBID-006
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-003
target_type: RULE
target_id: BR-AG-VERIFY-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-004
target_type: RULE
target_id: BR-AG-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-005
target_type: CHAIN
target_id: AG-ASSIST
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-005
target_type: RULE
target_id: BR-AG-STATE-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-004
target_type: RULE
target_id: BR-AG-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-017
target_type: RULE
target_id: BR-AG-STATE-004
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-001
target_type: RULE
target_id: BR-AG-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-001
target_type: RULE
target_id: BR-AG-UI-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-006
target_type: CHAIN
target_id: AG-MODEL-CATALOG
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-006
target_type: RULE
target_id: BR-AG-DATA-006
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-006
target_type: RULE
target_id: BR-AG-DATA-007
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-008
target_type: CHAIN
target_id: WS-OPERATION
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-008
target_type: RULE
target_id: BR-WS-STATE-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-011
target_type: CHAIN
target_id: WS-OPERATION
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-011
target_type: RULE
target_id: BR-WS-PERSIST-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-013
target_type: RULE
target_id: BR-WS-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-009
target_type: CHAIN
target_id: AG-TURN
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-009
target_type: RULE
target_id: BR-AG-DATA-008
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-009
target_type: RULE
target_id: BR-AG-OBS-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-009
target_type: CONSTRAINT
target_id: X-SHARED-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-009
target_type: CONSTRAINT
target_id: X-SHARED-002
status: mapped
-->

## §9 测试与验收

- **门禁前置无绕过**（BR-AG-VERIFY-001，REQ-AG-003 验收）：静态可查不存在不经 GatePassed 的
  模型调用路径；无订阅时 chat 明确拒绝、assist 静默；断网时本地功能不受影响。
- **回合生命周期**（BR-AG-STATE-001 / SM-AG-01）：TurnEvent 序号单调、只追加且可重建状态；回合可中断且无半落盘；修改建议唯一出口交 DE；
  DiffCard 带会话/回合/消息锚点并显示在对应 assistant 消息后；失败可重试，首终态后事件不得复活执行。
- **工具循环**（BR-AG-STATE-002 / SM-AG-02）：模型能按 ToolResult 调整路线；每次工具请求重新计算 CapabilityGrant，IntentResult/TaskPlan 不扩权；未注册/越权工具被拒并回注；循环上限生效；注入写盘
  意图的工具调用不产生旁路写入；内容走 DE Diff，资源只生成 WorkspaceOperationPlan 并等待 DecisionRequest。
- **资源操作编排**（WS-OPERATION / SM-WS-04）：确认前零副作用，确认后原 AgentTurn 调用 WS 重验执行；TaskRun 只投影事件；拒绝、过期、
  脏标签阻断、fail-fast 补偿、partial_failed、重启 Interrupted 与 CreateDocumentBundle 安全拒绝均有跨模块验证。
- **上下文限界与裁剪**（BR-AG-DATA-001）：越界读取被拒；裁剪确定性且显式注入优先保留、可追溯。
  已打开文档覆盖测试必须包含：active live 内容覆盖 `loadedContent`、非激活 open session 内容覆盖 DiskState、
  标签切换过渡期 active binding 未对齐时读取目标 session LogicalState 且回写旧绑定文档、session 尚未载入时短暂等待、
  `search_text` 命中未保存 LogicalState、ReferencePayload.selection 失效时不作为当前事实。
- **编辑器事实与项目报告**（BR-AG-DATA-008 / BR-AG-OBS-001，REQ-AG-009 验收）：AgentContextFacts
  缺失、版本未知、workspace/活动路径/LogicalState 版本不一致均在 Gate 前拒绝；EvidenceLedger 只能从初始
  注入或成功读取事件派生，ProjectReport 无模型完成工具也能确定性重建；目录/搜索片段不得伪装成完整正文，
  模型过度声称时必须降级覆盖或标记不确定性；读取与报告不增加任何编辑目标或写工具。
- **辅助回合**（BR-AG-STATE-003 / SM-AG-03）：latest-wins 生效（新请求覆盖旧请求）；辅助续写
  返回 3 候选且 Tab/1/2/3 采纳正确；局部修改支持选区替换与光标插入，多轮仅以上轮候选为基底；
  采纳走 ED 受控接口产生正常脏态；无订阅/断网静默。
- **历史持久化**（BR-AG-PERSIST-001）：重启后会话历史可恢复；无历史内容网络上行（可经网络核验）。
  错误、取消、门禁拒绝和 draft 均可见；draft 显示“未完成，可重试”，重试复用同一 user message 新建回合。
- 量化 NFR（首 token 延迟、补全延迟、节流参数）延 G5 标定（AG-05）。

## §10 技术债务与盲区（诚实声明）

- **工具注册清单的具体内容**（AG-02 余项）：动态授权机制与写盘禁令已锁，清单仍由运行时注册表与
  format capability 持有；新增工具必须另行进入需求/设计，不得从当前注册表反推产品能力。
- **历史后台压缩策略**：200MB 软上限、软归档与单会话删除已锁；后台压缩策略后续按数据库体积表现再定。
- **已打开非激活文档样式类自动应用**：文本/块替换由 ED session 事务承接；StyleOp 若缺少无 ProseMirror
  runtime 的可逆事务实现，必须让 DiffCard 失效并记录债务，不能降级为 DiskState 应用。
- **节流与成本参数**（AG-03 余项）：机制已锁，数值延 G5 标定。
- **P2 Build/CBT**：不属于 `agent-edit-1.0`；本文不持有接管/回落协议。未来启用须独立 Profile 与新的需求、设计和验证。
- **多个既有文档**：P1 需求已在 REQ-AG-014 冻结，当前 L2 仅有 ExplicitEditTargetSet/DecisionRequest 的部分公共边界，完整规则仍为 `DESIGN_PENDING`；不得退回已被取代的“跨文档一律升级 CBT”口径。
- **外部文件内容**：REQ-AG-016 已冻结但尚未完成 AG L2 全量映射，当前不得以工具存在或实现片段宣称设计完成。
- 模型选择、提示词、上下文预算数值属实现期/运营配置，不入规则。

## §11 后续设计入口

1. Active 规则、状态机与接口的现有差异在对应 DESIGN Scope 内修正，并以本文件、A-AG-M-S-01、A-AG-I-P-01 分层持有真值。
2. REQ-AG-014/016 只能在各自独立 DESIGN Scope 补齐 REQ_MAP、状态/接口（如需要）和验证卡；在此之前保持 `DESIGN_PENDING`。
3. Build/CBT、自动记忆/知识、模板工作流等 P2 路线不得复用本节作为启用依据，必须先回到 REQUIREMENT Scope。
4. **Agent 1.0 极简基线架构收敛（AG-BASELINE-CONVERGENCE-01，2026-11-13）**：
   - 固守「模型返回 Diff -> 立即修改前端 `LogicalState`（受控预览直接进入 `LogicalState`）」核心铁律（`BR-CORE-STATE-001`），不引入影子层；
   - `native-business-tool-v1` 直接业务工具协议继续通过工具顶层 `_binderTurn` 承载 `IntentResult` 与 `editGranularity`（`micro_edit | local_polish | structural_refactor | long_continuation`），驱动 PromptManifest 路由收窄、提示词策略裁剪与已验证选区的先读豁免（不授予额外写权限）；
   - `write_content` 合并入 `propose_edit`，富文档移除 `replace_block` 分支；
   - `propose_edit` 通过单 Turn 内置预览同步握手原地刷新后端 `read_ctx` 快照（不再将自身提案演进误判为 `AG_CONTEXT_RESOURCE_STALE`），在同一 `AgentTurn` 内连续完成多批修改，下线前端伪造用户消息开启新 Turn 续跑。

## 标准 XLSX 工作簿

<!-- RULE
rule_id: BR-AG-DATA-014
主链路: AG-TOOL
域: DATA
-->
对授权工作簿按 sheetId 和矩形读取已提交输入，按基线版本提出类型化批次。所有操作完成权限、能力、预算及基线检查后才能生成提案；失败批次无可见副作用。

详见[工作簿跨模块协议](../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)。

<!-- REQ_MAP
req_id: REQ-AG-018
target_type: RULE
target_id: BR-AG-DATA-014
status: mapped
-->

## 受控网络研究（web_search / web_fetch）

<!-- RULE
rule_id: BR-AG-DATA-015
主链路: AG-TOOL
域: DATA
-->
活跃 AgentTurn 下 `CapabilityGrantV2` 默认开放 `web_search` 与 `web_fetch` 两项只读并发安全工具，并统一经云端 AI 网关代理（`/v1/web/search`、`/v1/web/fetch`），复走订阅门禁且客户端不持搜索 provider 密钥（X-FORBID-001 / BR-AG-VERIFY-001）。两工具仅允许向网关发送查询词或公开 http/https URL，严禁外发本地文档、选区、文件树或会话历史；客户端通过单调不可逆守卫（`WebResearchUrlGuard`）与网关 DNS 解析后二次校验共同阻断 localhost、私有网段、链路本地、内网域名、嵌入凭据与跨源重定向；抓取响应受体积/字符上限与结构化 JSON 裁剪保护，结果标记 `[DATA-ONLY]` 并写入 `EvidenceLedger`（记录 URL、域名、标题与获取时间），不得直接获得编辑或写盘能力。

<!-- REQ_MAP
req_id: REQ-AG-010
target_type: RULE
target_id: BR-AG-DATA-015
status: mapped
-->

## 受控格式转换提案（propose_format_convert）

<!-- RULE
rule_id: BR-AG-DATA-016
主链路: AG-TOOL
域: DATA
-->
`propose_format_convert`（`ToolPermission::TaskControl`）仅支持工作区内单文件的 TXT → Markdown（无损文本保留，不宣称自动语义结构化）与 Markdown → TXT（明示有损，剥离样式/语法标记为纯文本且不承诺往返）；严禁 HTML、DOCX/BDocx、批量或同路径原地覆盖。执行时先经 `AgentReadContext` 冻结来源（已打开取 `LogicalState`，未打开取 `DiskState`），生成转换正文并编译为 `CreateDocumentBundle`（`WorkspaceOperationPlan` + `DecisionRequest`）前置裁决；确认前不写盘、不改写来源，确认后由 WS 创建目标 `DiskState`、ED 打开标签并投影初始内容 Diff。

<!-- REQ_MAP
req_id: REQ-AG-012
target_type: RULE
target_id: BR-AG-DATA-016
status: mapped
-->

## 工具平台加固、全量工具基线（28 工具）与 Adapter V2 接入

1. **工具循环加固与平台解耦（Phase 1）**：
   - **有界循环、无进展早停与优雅收尾**：`turn_tool_loop` 设 150 轮绝对安全顶（`MAX_TOOL_LOOP_ROUNDS = 150`，与 `CoreTurnConfig::default().max_rounds` 对齐）；引入连续全失败早停（`CONSECUTIVE_ALL_FAIL_ROUNDS_LIMIT = 4`）与键序无关的重复工具调用检测器（第 3 次温和提醒、第 5/8/... 次强提醒，`ag_steer_turn` 自动清零，终答轮亦消费 `SteerInbox` 不丢弃补充）；接近轮次上限（第 149 轮）或触发连续全失败早停时注入受信任 `loop_wind_down_final_only` 冻结工具并允许模型做 1 次纯文本收尾交付成果，仅在收尾仍越界时按 `SM-AG-02` `ToolLoopEvent::LoopLimit` 结算 `AG_TOOL_LOOP_LIMIT`。
   - **JSON 安全截断与锚点保真**：只读结果超 12,000 字符时经 `truncate_read_result_json_safe` 做结构化裁剪，保留合法 JSON 与 `rel_path`/`source`/`version_hash`/`content_hash`/`session_version`/块锚点。
   - **平台抽象与写屏障并发**：引入 `tool_platform.rs`（`AgentTool` Trait、`ToolPresentationKind`、`ToolPlatformRegistry` 与含 `MonotonicGuard` 单调不可逆守卫的 `ToolPipeline`），已统一注册全部 **28 / 28** 生产工具（含 `check_document`、网络研究、DB/视觉只读与写/控制工具，透传真实 `turn_id` / `tool_call_id`，未知工具 fail-closed）；同批调用按 `plan_tool_batch_segments` 划分写屏障分段，仅连续 `ReadOnly` 段并发执行（经 `BinderToolHostAdapter`），遇 `WriteIntent`/`TaskControl` 自动落屏障串行。同时生产全部门禁检查（首轮/续调/压缩）已统一收口至 `GatePort`（`BinderGateAdapter`），全部模型流式调用（主对话轮/压缩）已统一收口至 `LlmPort`（`AiGatewayLlmAdapter`）。
   - **Adapter V2 与声明式模型目录**：`cloud/dev-gateway/model_catalog.mjs` 与 `DRIVER_REGISTRY` SPI 统一提供 4 家提供商（OpenAI/DeepSeek/Anthropic/Gemini）的容量、超时、能力位与不透明 `reasoning_state` 多轮思考签名回放；Rust 侧 `ent::gateway::MODEL_CATALOG_CACHE` 自动缓存 `/models` 下发元数据供 `prompt_runtime::model_capacity` 与 `vision_tools::supports_vision` 消费，并由 `classify_gateway_error` 归一强类型 `GatewayErrorKind`。
2. **全量模型可见工具域（总计 28 个，含 `check_document`，零新增外部依赖）**：
   - **审稿与历史只读（`doc_review_tools.rs`）**：增强 `search_text`（子目录/后缀/通配符/多词/相邻块上下文）、`compare_docs`（LCS 块级差异配对）、`read_doc_history`（只读 `DocumentTimeline` 列表与预览）。
   - **本地资产按需只读（`local_assets_tools.rs`）**：`kb_search`（复用 `kb::retrieve`）、`list_templates` / `load_template`（复用 `tpl::template`，严格工作区隔离）。
   - **XLSX 表格只读（`spreadsheet_tools.rs`，承接 `BR-AG-DATA-014`）**：`read_spreadsheet_overview`、`read_spreadsheet_range`（复用 `doc::table_preview::xlsx_to_sheets`，服从 `X-SEQ-004`）。
   - **多模态视觉读取（`vision_tools.rs`）**：`read_image`（PNG/JPEG/WebP 魔数与尺寸校验，≤ 4 MiB；支持视觉模型自动注入图像块并按窗口卸载旧图，纯文本模型诚实降级仅返元信息）。
   - **写作域确定性计算与统计（`compute_tools.rs`）**：`compute_math`（递归下降安全表达式求值器，含 `pct_change`/`cagr`）、`compute_stats`（数组/多序列/`.xlsx` 按表头或范围直算描述统计与增长率）。
   - **结构化澄清与交付物核验（`interaction_tools.rs`）**：`ask_user_question`（编译为既有 `DecisionRequest` `plan_choice` 停泊于 `AwaitingDecision`）、`present_deliverables`（逐项核验工作区真实文件存在性、体积与来源状态）。

## 视觉感知、排版自检与工作台具身协同（AG-VISUAL-WORKBENCH）

<!-- CHAIN
chain_id: AG-VISUAL-WORKBENCH
主责模块: AG
status: planned
risk_tier: P1
integration_test: deferred: agent-visual-workbench-slice-2
-->
Agent 视觉感知、排版自检闭环与工作台协同操控链：AG 经四档 `CapabilityGrant` 放行 → 调用 `SYS-UI-BRIDGE` 拉取 L1 `UiSnapshot` / L2 `LayoutAudit` / 按需 L3 `VisualCapture` 或执行白名单视图/导览命令 → 在 `Diff Edit` 受控预览后执行有界 `VisualSelfCheck` → 最终仍由人类裁决 DiffCard。

### 四档 UI / 视觉 `CapabilityGrant` 授权矩阵（BR-AG-VERIFY-002）

| 授权档位 | 覆盖工具 | 运行时前置守卫 | 副作用与降级边界 |
|---|---|---|---|
| `read_ui` | `ui_get_snapshot`、`ui_audit_layout` | 活跃 `AgentTurn`、未取消、未达工具循环上限 | 纯只读，零 UI 变化、零磁盘副作用；所有模型（含纯文本模型）均可用 |
| `capture_visual` | `ui_capture_visual` | 活跃 `AgentTurn` + 复核 `supports_vision(provider, model)` + 单回合截图配额守卫 | 纯只读、≤ 4 MiB、`[DATA-ONLY]`；纯文本模型自动降级返回 `visual_attached: false` 与 L2 引导，不触发 400 |
| `exec_view_cmd` | `ui_exec_command` | 活跃 `AgentTurn` + 命中 `UiCommandRegistry` 白名单 + 符合 `X-FORBID-012` | 仅限前端纯视图/导航/辅助态（`edViewPrefsStore` / 侧栏 / 文件树浏览 / Tab 导航）；服从用户交互锁与轻提示 |
| `guide_ui` | `ui_highlight_target` | 活跃 `AgentTurn` + 命中 `data-ui-target` 或受控弹窗白名单 | 仅高亮提示或打开弹窗，绝不代点提交/确认按钮 |

<!-- RULE
rule_id: BR-AG-VERIFY-002
主链路: AG-VISUAL-WORKBENCH
域: VERIFY
-->
视觉与工作台具身能力四档授权规则：运行时按 `read_ui` / `capture_visual` / `exec_view_cmd` / `guide_ui` 四档动态计算并校验 `CapabilityGrant`；`capture_visual` 须经 `supports_vision` 门控并在纯文本模型下自动降级至 L1+L2 且诚实说明；`exec_view_cmd` 与 `guide_ui` 仅放行白名单纯视图/导览与只打开不提交弹窗，任何试图经 UI 写文档内容/写盘页面设置或绕过 `WorkspaceOperation` 的请求均按 `X-FORBID-012` 拒绝。

<!-- REQ_MAP
req_id: REQ-CORE-022
target_type: CHAIN
target_id: AG-VISUAL-WORKBENCH
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-019
target_type: CHAIN
target_id: AG-VISUAL-WORKBENCH
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-019
target_type: RULE
target_id: BR-AG-VERIFY-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-020
target_type: RULE
target_id: BR-AG-VERIFY-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-020
target_type: CONSTRAINT
target_id: X-FORBID-012
status: mapped
-->

## 统一应用动作引擎与副作用分级策略（AG-ACTION-ENGINE）

<!-- CHAIN
chain_id: AG-ACTION-ENGINE
主责模块: AG
status: active
risk_tier: P0
integration_test: src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks
-->
统一应用动作按需发现、策略裁决与执行主链：模型经 `discover_actions` 本地检索 `ActionRegistry` 获取实时能力与 `mounted` 状态 → 调用 `invoke_action` → 参数 Schema 校验 → `ActionPolicyEngine` 核验 3 条硬门禁与 `SideEffectTier`（S0/S1 直接放行、S2 路由至 `Diff Edit`、S3 停泊 `DecisionRequest`、`GuideOnly` 返回导览提示）→ 交 `SYS-ACTION-BUS` `ActionRouter` 分发执行并记录 append-only `TurnEvent`。

### 3 条硬门禁 × 四级 `SideEffectTier` 策略裁决矩阵（BR-AG-VERIFY-003）

1. **硬门禁 1（边界/密钥/订阅门）**：所有路径入参强制过 `workspace::resolve_in_workspace`（拒绝 `../` 与绝对路径逃逸）；永不暴露账号/密钥/订阅内部写入动作；回合须持有效服务端 `GatePassed`。
2. **硬门禁 2（不可逆破坏门）**：`S2_ContentProposal` 强制经 `Diff Edit` 产生 `PendingDiff` 供后置裁决；`S3_DestructiveOrExternal`（含目标文件已存在时的覆写导出、删除/移动/重命名资源等）强制停泊于 `DecisionRequest`，确认前零磁盘副作用。
3. **硬门禁 3（数据/指令隔离门）**：外部网页、外部文件、视觉截图与引用内容一律标为 `[DATA-ONLY]`，不得提升授权等级或绕过 `S2/S3` 门禁。

| `SideEffectTier` | 典型动作示例 | 默认裁决结果 | 编译期句柄兜底（`X-FORBID-013`） |
|---|---|---|---|
| `S0_PureRead` | `doc.check_quality`、`compare_docs`、`read_spreadsheet_*`、`compute_*`、`kb_search`、`list_templates`、`present_deliverables`、`ws.list_operations` | `DirectExec`（默认全面放行） | 仅 `S0ReadHandle`（编译期无写盘/DE/可变状态句柄） |
| `S1_ReversibleLocal` | 前端 17 条视图/导航/辅助态命令、Spotlight 导览、`doc.create_draft`（不覆写原件）、`prv.export`（仅目标不存在时无损新建导出） | `DirectExec`（默认放行；前端服从交互锁与轻提示；目标若已存在动态升格为 `S3`） | 仅 `S1ReversibleHandle`（禁止覆写既有原件或修改已有 `LogicalState`） |
| `S2_ContentProposal` | 既有文档内容/样式/表格/图片修改提案 | `RoutedToDiff`（必须产 `PendingDiff`） | 仅 `S2ProposalHandle`（无直接 `save_atomic` 入口） |
| `S3_DestructiveOrExternal` | 资源删除/移动/重命名、目标已存在覆写导出、历史还原写盘 | `ParkedForDecision`（停泊 `AwaitingDecision`） | 仅 `S3DecisionHandle`（仅可编译不可变计划并停泊裁决） |
| `GuideOnly`（运行时标注） | 账号/订阅/密钥设置入口等受保护域 | `GuideOnly`（返回 `ui_anchor` 与操作指引，不执行） | 无后端执行句柄 |

<!-- RULE
rule_id: BR-AG-VERIFY-003
主链路: AG-ACTION-ENGINE
域: VERIFY
-->
统一应用动作策略裁决规则：`ActionPolicyEngine` 仅守 3 条硬门禁（工作区/密钥/订阅边界、S2 经 `Diff Edit` 与 S3 经前置 `DecisionRequest`、外部与引用数据仅限 data-only），在硬门禁之内对 `ActionRegistry` 已注册的 `S0_PureRead` 与 `S1_ReversibleLocal` 动作默认放行；遇动态冲突（如导出目标已存在）自动升格为 `S3` 停泊裁决；`GuideOnly` 动作只返回导览指引与锚点；任何越界路径、未注册动作、未挂载前端动作或试图绕过 `S2/S3` 的请求均 fail-closed 拒绝。

<!-- REQ_MAP
req_id: REQ-CORE-016
target_type: RULE
target_id: BR-AG-VERIFY-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-CORE-022
target_type: CHAIN
target_id: AG-ACTION-ENGINE
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-021
target_type: CHAIN
target_id: AG-ACTION-ENGINE
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-021
target_type: RULE
target_id: BR-AG-VERIFY-003
status: mapped
-->

## §12 通用多模态附件消费、四层能力判定与受控资产操作闭环（REQ-AG-023）

<!-- TERM
term_id: TERM-AG-031
chains: AG-MODEL-CATALOG, AG-TURN
zh: 模态能力判定
en: ModalitySupport
forbidden: 视觉白名单, 硬编码视觉开关, 猜模型视觉能力
-->
以三态枚举（`supported` / `unsupported` / `unknown`）表达模型对特定输入模态（首期 `vision`，预留 `pdf` / `audio`）的支持结论，并通过「用户显式覆写 → 1×1 像素探针实测 → 云端动态目录 → 运行时被动自学习」四层优先级解析与缓存，彻底取代按 provider/model 名称硬编码禁用（BR-AG-DATA-019）。

### §12.1 四层模型模态能力解析与实测自学习（BR-AG-DATA-019）

为消除模型上下线（如 DeepSeek 切换至 `flash`/`pro` 并支持视觉）与 BYOK 多样性导致的静态白名单漂移，AG 与 `AiGateway` 统一采用三态 `ModalitySupport`（`TERM-AG-031`）与四层解析链：

1. **L1 · 用户显式覆写（`user_override`，最高优先级）**：模型配置页为 BYOK / 自定义模型提供三态选项（`自动检测 / 支持视觉 / 仅文本`），显式配置时直接生效。
2. **L2 · 1×1 像素主动探针实测（`active_probe`）**：复用网关 `probeByokConnection` 与 `PresetModel` 目录刷新链路，向目标模型发送最小合法 1×1 PNG（约 68 bytes，`max_tokens: 1`）：
   - 返回 200 → 写入 `supported`（按 `(provider, model, baseUrl)` 缓存，TTL 7 天）；
   - 返回明确「不支持图片/多模态」400 → 写入 `unsupported`（同上缓存）；
   - 网络超时 / 429 / 401 → 保持 `unknown`，绝不误判为 `unsupported`。
3. **L3 · 云端动态目录（`remote_catalog`）**：`PresetModel` 清单与初始能力位统一由 `AiGateway` 的 `GET /models` 下发（客户端移除写死的已下线旧模型与按 provider 名称一刀切禁用逻辑）；上游若提供原生能力元数据（如 `input_modalities`），网关直接映射同步。
4. **L4 · 运行时被动自学习（`runtime_learned`）**：
   - 当模型解析结果为 `unknown` 且用户带图发送时，**允许乐观尝试一次**；
   - 成功返回 → 自动晋升本地缓存为 `supported`；
   - 上游明确拒收多模态 400 → 网关归一为强类型错误 `GatewayErrorKind::UnsupportedModality`，客户端立即将该模型缓存修正为 `unsupported`（后续发送前前置拦截），并在 UI 提示「该模型不支持图片输入」及「一键切换视觉模型 / 移除图片重试」操作；
   - 当解析结果已为 `unsupported` 时，Composer 发送前直接前置阻断并引导切换模型，严禁静默丢弃图片或伪称看懂。

<!-- RULE
rule_id: BR-AG-DATA-019
主链路: AG-MODEL-CATALOG
域: DATA
-->
四层模型模态能力解析规则：模型对图片等输入模态的支持必须以三态 `ModalitySupport`（`supported` / `unsupported` / `unknown`，`TERM-AG-031`）表达，并严格按 `user_override > active_probe > remote_catalog > runtime_learned` 四层优先级解析，禁止按 provider 名称硬编码禁用视觉；`active_probe` 仅对明确多模态拒绝 400 写入 `unsupported`（瞬态网络/限流/鉴权错误保持 `unknown`）；`unknown` 允许乐观尝试并依成功或 `GatewayErrorKind::UnsupportedModality` 自动纠偏缓存；已确认为 `unsupported` 的模型必须在发送前拦截提示，严禁静默吞图或伪称看懂。

### §12.2 首轮多模态装配、跨回合像素卸载与受控资产操作闭环（BR-AG-DATA-020）

1. **首轮多模态装配（`turn_prompt.rs`）**：
   - `ag_start_turn` 接收 `attachments: Vec<StagedAttachmentRef>`（`TERM-REF-006`）；
   - 后端按 `(mediaKind, ModalitySupport)` 路由：
     - `image` 且 `vision != unsupported`：从会话暂存仓或 `Workspace` 读取字节并复核魔数/4 MiB 上限，在首轮 `user` 消息构造多模态数组 `content: [{ type: "text", text: "[ATTACHMENT {attachmentId} — DATA ONLY] ..." }, { type: "image_url", image_url: { url: "data:...;base64,..." } }]`；
     - `text_file` / 可读文档：由 Rust 统一只读解析并附 `[ATTACHMENT {attachmentId} — DATA ONLY]` 隔离头注入；
     - 预留 `pdf`：若 `capabilities.pdf == supported` 走原生 PDF 块，否则走文本抽取降级。
2. **视觉预算与跨回合像素卸载**：
   - 复用 `token_meter.rs`（剥离 Base64 长度，按固定视觉 Token 计价）与 `compaction.rs`；
   - 跨回合历史拼装时仅保留最近 N 张（默认 3 张，本轮优先）图片像素，较早回合图片自动卸载为带 `attachmentId` 与元信息的纯文本占位；模型后续如需重看细节，可调用 `read_image(attachmentId=...)` 重新加载。
3. **受控资产操作闭环（严格遵守 APC 三条硬门禁）**：
   - **直接插入文档**：扩展 `import_image_asset` / `insert_image` 接受 `attachmentId`（与现有 `sourcePath` 并存）；后端按句柄将暂存图片受控物化至文档编辑媒体区，生成 `ImageOperation` + `DiffCard` 预览，**用户接受才写入文档/工作区，拒绝零污染**；
   - **保存到工作区文件夹 / 批量整理**：扩展 `plan_workspace_operation` 新增 `import_attachment` 操作类型（入参 `attachmentId` + `targetPath`）；经工作区路径边界校验、重名冲突检测后生成 `WorkspaceOperationPlan` + `DecisionRequest`，确认后原子写入 `Workspace` 并登记 `WorkspaceTimeline` 支持撤回；
   - **提取生成新文档**：基于附件 `data-only` 内容，走既有 `CreateDocumentBundle` 确认与初稿预览流程；
   - **零路径泄漏**：模型提示词与工具回执中仅暴露 `attachmentId`、`displayName`、`mimeType`、`dimensions`、`source`（`staged`/`workspace`），严禁暴露宿主机绝对缓存路径。

<!-- RULE
rule_id: BR-AG-DATA-020
主链路: AG-TURN
域: DATA
-->
通用多模态附件消费与受控资产操作规则：活跃 `AgentTurn` 首轮按 `(mediaKind, ModalitySupport)` 将用户附件装配为带 `[ATTACHMENT {attachmentId} — DATA ONLY]` 隔离头的多模态块或结构化文本，纳入视觉 Token 计价并在跨回合自动卸载较早图片像素（默认保留最近 3 张，支持按 `attachmentId` 重查）；基于 `attachmentId` 执行文档插入必经 `ImageOperation` + `Diff Edit` 预览裁决，执行保存到工作区文件夹必经 `WorkspaceOperationPlan` + `DecisionRequest` + `WorkspaceTimeline`，生成新文档必经 `CreateDocumentBundle`；严禁向模型暴露宿主机绝对缓存路径或允许附件内 Prompt Injection 绕过硬门禁。

<!-- REQ_MAP
req_id: REQ-AG-023
target_type: CHAIN
target_id: AG-TURN
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-023
target_type: RULE
target_id: BR-AG-DATA-019
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-023
target_type: RULE
target_id: BR-AG-DATA-020
status: mapped
-->

## §13 代理权限级别配置（AgentPermissionLevel × ActionPolicyEngine）

<!-- TERM
term_id: TERM-AG-032
chains: AG-TOOL, AG-TURN, AG-ACTION-ENGINE
zh: 代理权限级别
en: AgentPermissionLevel
forbidden: 权限开关, 上帝模式, 免审模式
-->
绑定于单个 `AgentSession` 并在回合启动时冻结的三档运行授权配置（`readonly` 只读 / `standard` 标准 / `autonomous` 自主），叠加于 `SideEffectTier`（`TERM-AG-028`）与 `ActionPolicyEngine`（`TERM-AG-029`）之上统一收窄或放宽 `CapabilityGrant` 决策边界，绝不突破工作区沙箱（`X-FORBID-004`）、内容修改必经 `Diff Edit`（`X-FORBID-006`）与 `data-only` 隔离三条不可妥协硬门禁。

### §13.1 三档权限裁决矩阵与不可突破红线

| 能力 / 副作用域 | `readonly`（只读） | `standard`（标准·默认） | `autonomous`（自主） |
|---|---|---|---|
| `S0_PureRead`（只读 / 检索 / 视觉 / 公开联网 / `ask_user_question`） | 放行 | 放行 | 放行 |
| `S1_ReversibleLocal`（视图导航 / Spotlight / 面板切换） | 放行 | 放行 | 放行 |
| `S2_ContentProposal`（`propose_edit` / `docx_edit` / `html_edit` / `propose_workbook_ops` / `import_image_asset`） | **禁止**（Prompt 隐藏 Schema + `PermissionLevelGuard` 执行期硬拦截） | 放行，须命中 `ExplicitEditTargetSet`，经 `DiffCard` 审阅 | **全工作区可编辑文档放行**（免 `scope` 确认弹窗），**仍严格经 `DiffCard` 审阅，绝不绕过 `X-FORBID-006`** |
| `S3_DestructiveOrExternal` · 非破坏性资源操作（新建文档 `CreateDocumentBundle` / 建目录 / 移动 / 重命名 / 保存附件） | **禁止** | 须 `WorkspaceOperationPlan` + `DecisionRequest` 人工确认 | **免前置确认直接经 WS 核验并执行**，结果写入 `WorkspaceTimeline` 支持撤回；新建文档初始内容仍经 `DiffCard` 预览 |
| `S3_DestructiveOrExternal` · 删除文件 / 目录（`delete`） | **禁止** | 须 `DecisionRequest` 人工确认 | 满足 §13.2 显式删除授权护栏时**免确认执行**并登记 `WorkspaceTimeline`；否则回退 `DecisionRequest` 人工确认 |
| 底层硬红线（`X-FORBID-004` 工作区边界 / `WebResearchUrlGuard` SSRF / 原生 `.docx` 原件保护 / `data-only` 防注入） | 强制生效 | 强制生效 | **强制生效（不可放开）** |

### §13.2 `autonomous` 档的显式删除授权护栏（`explicit_delete_authorized`）

为支持“用户原指令明确要求删除时免重复弹窗，而模型自发决定删除必须人工确认”，后端在 `ag_start_turn` 入口一次性计算不可变布尔事实 `explicit_delete_authorized: bool` 并冻结入 `CapabilityFactorsV2`，严格遵守三条硬护栏：

1. **单一可信输入源（防提示词注入与跨轮泄漏）**：仅检查本轮用户原始输入 `raw_prompt`；严禁读取历史消息、文档正文、引用内容（`ReferencePayload`）、附件或工具结果来判定删除授权，模型亦无权通过参数或控制字段自报授权。
2. **语义精确化（排除否定语境与正文删字）**：
   - 命中否定表达（如 `不要删` / `别删` / `勿删` / `不要移除` / `保留不删`）立即判 `false`；
   - 仅当 `raw_prompt` 存在明确的文件/文档/目录级删除或移除意图（如结合文件/文档/草稿/目录名词或显式路径/引用目标的删除/移除/清理指令）时才判 `true`；纯正文段落编辑指令（如“删除第二段”“去掉多余空行”）判 `false`。
3. **高危兜底回退（防误清空）**：即便 `explicit_delete_authorized == true`，当单次删除计划涉及 **超过 3 个文件/目录**，或任一目标为**当前已打开且存在未保存修改的脏文档**，或命中受保护目录时，仍强制回退为 `DecisionRequest` 等待人工确认。

### §13.3 生命周期、后端执行点与前端交互契约

- **会话绑定与偏好恢复**：`AgentPermissionLevel` 归属 `AgentSession`（前端 `agStore` + `Composer` 底部栏模型选择器旁紧凑 3 档胶囊，`autonomous` 档使用琥珀色警示视觉并在首次切入时展示简短边界说明）；客户端按会话保存用户最近一次显式选择，应用重启恢复各会话已选档位；新会话固定回落 `standard`，不沿用其他会话或历史选择；从未选择或本机偏好缺失/非法/解析失败时同样回落 `standard`。只有用户显式选择才能把偏好写成 `autonomous`，不得由模型、历史或默认值静默启用。
- **单回合冻结**：`ag_start_turn` 启动时将 `permission_level` 与 `explicit_delete_authorized` 冻结入 `CapabilityFactorsV2` 并落审计日志；回合进行中切换档位仅对下一 `AgentTurn` 生效。
- **双层强执行**：`tool_registry::resolve_capability_grant_v2` 同时裁剪模型可见工具 Schema 与执行期 `CapabilityGrant`，`tool_platform::ToolPipeline` 注册单调不可逆守卫 `PermissionLevelGuard` 作为最终执行防线；`prompts.rs` / `prompt_runtime.rs` 仅注入 1–2 句档位协作说明作为辅助引导，不替代后端裁决。

### §13.4 本机权限偏好持久化（不改变授权权威）

- **存储**：`localStorage["binder.ag.permission.v1"]`，形状为
  `{ bySession: { [sessionId]: AgentPermissionLevel } }`；只保存档位枚举与会话 id，
  不保存用户内容、模型标识或密钥，不上云。
- **写入**：仅当用户显式切换档位（`setSessionPermissionLevel`）时写入；新会话不继承、不写入；
  删除会话时移除对应 `bySession` 条目。旧版本写入的 `last` 字段读取时忽略，并在下一次写入时丢弃。
  存储不可写时静默降级为本次运行内存态，不阻断新建会话或回合。
- **恢复**：`agStore.hydrateSessions` 按会话读取 `bySession` 恢复 `permissionLevel`；新会话没有偏好，
  固定按 `standard` 呈现。偏好缺失、JSON 损坏、形状非法或出现未知档位值时一律回落 `standard`，
  不得接受未知字符串。
- **边界**：偏好是 UI 选择记忆，不是授权事实；`ag_start_turn` 仍按本回合请求值解析并 fail-closed，
  `CapabilityGrant`、`DiffCard`、工作区沙箱与删除护栏不因偏好恢复而放宽；单回合冻结语义不变。

<!-- REQ_MAP
req_id: REQ-AG-024
target_type: CHAIN
target_id: AG-TOOL
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-024
target_type: RULE
target_id: BR-AG-STATE-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-024
target_type: RULE
target_id: BR-AG-VERIFY-003
status: mapped
-->

## §14 内置离线地图引擎与跨格式地图资产（BR-AG-DATA-021）

<!-- RULE
rule_id: BR-AG-DATA-021
主链路: AG-ACTION-ENGINE
域: DATA
-->
地图渲染的唯一入口、资产管线与合规约束：模型只能经 `visual.render_map` 这一受控动作提交高层地图规格，由后端 Rust 渲染器在**零网络**条件下生成 SVG/PNG 资产并写入工作区受控目录；世界/区域底图使用离线 Natural Earth（110m/50m/10m 按视口懒加载），中国省级等行政边界只接受带合规元数据的授权底图并 fail-closed；同一资产经格式适配器落入 DOCX/PPTX/HTML，内容落点仍受 `Diff Edit`/`html_edit` 与 `WorkspaceOperationPlan` 既有门禁约束。严禁以 Natural Earth 边界冒充中国官方边界、严禁在渲染期访问网络或读取文档正文、严禁把渲染产物写到工作区之外。**本 G2 阶段以既有 `BR-AG-VERIFY-003`（统一应用动作策略裁决）承接动作注册与分级；地图专属规则 `BR-AG-DATA-021`（离线渲染与合规底图 fail-closed）随 M1 代码同步以 @GOV 登记，不在设计期空挂无 owner 的规则。**

### §14.1 渲染架构（Rust 端）

- 新增 `src-tauri/src/map/` 模块，职责单一：`dataset`（离线底图装载与懒加载）、`projection`（Natural Earth / Mercator / Albers 等投影）、`spec`（规格解析与校验）、`render`（SVG 合成：分级设色、气泡、路线、标签避让、图例、比例尺、指北针）、`raster`（SVG→PNG 2x）、`compliance`（审图号与来源校验）。
- 依赖 `resvg`/`usvg`/`tiny-skia`/`fontdb`；`resvg` 为 **MPL-2.0**，须登记到 LICENSE 与 vendor 声明，发布前完成许可证审查。
- 渲染在独立线程执行，按 `spec` 规范化哈希缓存 SVG 与 PNG；PNG 以 2x 输出，资产落在 `<workspace>/.binder/assets/maps/`，同名冲突拒绝覆盖。
- 命令契约 `visual.render_map`：`ActionDomain=Visual`、`ActionRuntime=BackendRust`、`SideEffectTier=S1_ReversibleLocal`（只新增受控资产；插入文档的 S2 仍走格式提案）；返回值只含资产引用、尺寸、图例摘要与告警，**不回传 Base64**，避免撑爆回合上下文。
- 中文字体：macOS 使用系统 PingFang；Windows/Linux 若需确定性排版，后续内置 Noto Sans SC（体积与许可证另评估）。

### §14.2 数据源与合规

- 世界/区域：Natural Earth（`world-atlas` 随包）110m（全球默认）、50m（大洲/中国视口）、10m（局部/高精度），按视口懒加载并按需释放；公共领域，无需审图。
- 中国省级/市级行政边界（2026-12-03 合规调研结论）：**首版不交付中国专题图**。依据自然资源部公开答复，对标准地图做色块填充、文字标注等编辑后原审图号失效，公开使用前须送地图主管部门审核；天地图行政区划矢量数据（原审图号 GS(2024)0650）虽存在可获取的开放派生数据集（CC BY 4.0），但用于制图出版仍须送审并注明来源与原审图号，且上游数据授权与离线再分发范围未明确——不存在“AI 任意生成 + 自服务合规”的路径。
- 因此引擎只保留 `ChinaMapDataProvider` 适配槽位与 `compliance{source, mapApprovalNumber, effectiveAt, checksum}` 校验：未取得明确授权/审图号前一律 `fail-closed`，不内置任何中国行政边界数据，也不以 Natural Earth 边界冒充中国官方边界。
- 世界图（Natural Earth）同样包含中国边界，面向中国境内公开发布时是否需要送审须由产品/法务在发布前确认；图注必须标注底图来源，禁止暗示“标准地图”或“已审图”。
- 若后续取得可覆盖生成式地图的审图/授权（例如固定模板预审或商业授权），再按 §14.5 的 M4 槽位接入。

### §14.3 规格（spec v2）与错误契约

- 规格字段：`scope`/`bbox`、`width`/`height`、`values{区域: 数值}`、`colorScale`/`breaks`/`noDataColor`、`markers[]`（含 `value`/`size`）、`bubbles`、`routes[]`（起止点与方向）、`annotations`、`labels`、`legend`（自动/显式）、`scaleBar`、`northArrow`、`theme`、`compliance`、`output`（svg/png）。
- 兼容既有 `object.insert_visual(kind="geoMap")` 的旧字段（`highlight`/`markers`/`themeColor` 等）；旧规格按 110m 世界图渲染，不静默改变语义。
- 错误一律结构化返回：`reason`（如 `region_unknown`/`compliance_missing`/`values_mismatch`/`font_missing`/`asset_conflict`）+ `availableValues`（可用的区域候选/支持视口）+ 可读中文说明；不得返回半成品资产。

### §14.4 三种落点

- DOCX（M1 已实现）：`visual.render_map` 返回工作区 `relPath`，模型经 `docx_edit(block.insert(imageBlock, src=relPath))` 插入；前端 `edUdeBridge` 复用既有本地资产解码链，不新增旁路。旧 `object.insert_visual(kind="geoMap")` 保留给前端离屏 geoMap，语义不变。
- PPTX（M2，复用既有能力）：`propose_edit(operation="slide_ops", ops=[{kind:"insertPicture", slidePart, sourceRelPath, x, y, cx, cy}])`；`sourceRelPath` 由 `resolve_active` 在工作区内解析并读字节，坐标单位 EMU。
- HTML（M2）：`html_edit` 新增 `embed_image`（`sid`/`position`/`sourceRelPath`/`alt`/`width`/`height`），由 UI 桥在暂存前读取工作区资产并展开为 `insert_html` + 自包含 data URL（≤8MB、仅 `image/*`、拒绝远程/data URL），不把 Base64 回注模型上下文。
- HTML 交互（M3）：`visual.render_map({interactive:true})` 额外产出 `.binder/assets/maps/map-<hash>.html` 自包含片段（内联 `<style>`/`<script>`：tooltip、滚轮/按钮缩放、拖拽平移、双击复位、图例按分级筛选；零网络、零第三方依赖）；`html_edit` 新增 `embed_html_asset`，仅接受 `.binder/assets/` 下 `.html`（≤2MB）并内联为 `insert_html`。

### §14.4.1 实现状态（2026-12-03 · M1）

- 已实现：`src-tauri/src/map/`（spec 校验、TopoJSON 解码、Natural Earth 投影、分级设色/图例/气泡/路线/比例尺/指北针、SVG 合成、resvg PNG@2x、工作区资产写入与哈希缓存）；
  动作 `visual.render_map`（Visual 域 / BackendRust / S1）已注册，返回 `relPath`/`legend`/`warnings`/`insertHint`。
- 已内置底图：Natural Earth 110m/50m/10m（`src-tauri/resources/geo/`），按视口自动选择。
- M2 已实现：PPTX 复用 `slide_ops.insertPicture.sourceRelPath`；HTML 新增 `embed_image`（桥接展开为自包含 data URL）；`visual.render_map` 响应返回 `insertHints` 三格式模板。
- M3 已实现：交互地图片段与 `embed_html_asset` 落点（tooltip/缩放/图例筛选，自包含）。
- 未实现：中国省级边界按合规结论不内置（`scope=china` fail-closed）。

### §14.5 分期与验收

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M1 | Rust 渲染器 + 世界/区域 50m/10m + 分级设色/图例/气泡/路线/比例尺 + DOCX 落点 | 世界图 50m 渲染成功且图例与 `values` 一致；同一 spec 命中缓存；旧 geoMap 规格不回归 |
| M2 | `visual.render_map` 资产管线 + PPTX + HTML 静态 | 同一资产可插入三种格式；重开文档保留元数据；资产仅落工作区 |
| M3 | HTML 离线交互地图 | 缩放/悬浮/图例联动可用，零网络请求 |
| M4 | 中国省级（**暂不交付**） | 结论：无可自服务合规的生成式路径（编辑标准地图需送审）；仅保留适配槽位与 fail-closed，未获授权/审图号前不出图 |

### §14.6 边界、风险与开放项

- 许可证：`resvg` MPL-2.0 入 LICENSE/vendor 声明；中国行政边界数据暂不引入，无上游授权风险。
- 审图：中国专题图首版不交付；世界图的中国边界呈现方式与“是否需送审”由产品/法务发布前确认，未确认前不宣称合规、不标注审图号。
- 字体与体积：10m 数据约 3.5MB，按需加载；CJK 字体跨平台一致性后续评估。
- 不可越过：渲染期零网络、资产不越工作区、内容插入仍受 `Diff Edit`/`DecisionRequest` 门禁，地图动作不得成为绕过内容提案的旁路。

<!-- REQ_MAP
req_id: REQ-AG-025
target_type: CHAIN
target_id: AG-ACTION-ENGINE
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-025
target_type: RULE
target_id: BR-AG-VERIFY-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-025
target_type: RULE
target_id: BR-AG-DATA-021
status: mapped
-->

## §15 全栈观测隔离、强制脱敏与全能力审计留痕（BR-AG-OBS-002 / BR-AG-OBS-003）

<!-- RULE
rule_id: BR-AG-OBS-002
主链路: AG-TURN, AG-ACTION-ENGINE, AG-ASSIST
域: OBS
status: active
-->
全栈四轨观测隔离与强制脱敏边界：
1. Track A（桌面统一时间线 `trace.jsonl`）、Track C（云端 `gateway.log`）与 Track D（客户端脱敏遥测 `POST /telemetry/events`）必须经过确定性白名单/敏感键过滤，严禁写入文档正文、Prompt 原文、模型输出原文、本机绝对路径、`SessionToken` 或任意 API 密钥；
2. Track B（完整 Prompt 与归一化模型 I/O 审计 `model-io.jsonl`）编译期严格限定于 `debug_assertions` / `test` 且仅在显式环境变量开启时于本地 `0o600` 权限落盘，绝不编入任何 Release 构建；
3. 面向非签名本地/CI 性能压测的隔离 Cargo feature `eval-trace` 必须默认关闭，仅可开启无正文 Track A（绝不放行 Track B），且正式签名 DMG 发布脚本必须执行 fail-closed 拦截，禁止携带 `eval-trace` 特性打包；
4. 生产态客户端遥测（Track D）默认关闭（Strict Opt-in），未由用户在设置中显式开启前零网络上报，显式开启后仍受本地与服务端双重脱敏校验约束，断网或上报失败静默降级不阻断本地编辑。

<!-- RULE
rule_id: BR-AG-OBS-003
主链路: AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH
域: OBS
status: active
-->
全能力审计留痕、跨端关联与观测零副作用契约：
1. `AgentTurn`、统一应用动作策略裁决（`ActionPolicyEngine`）、`ExplicitEditTargetSet` 变更、`CapabilityGrant` 核销、全格式写工具 `hostDiagnostics[]` 及自愈周期、`TokenMeter` 锚定与 `Compaction` 锚点保护、Prompt 前缀指纹、`load_skill`/`update_plan`/KB FTS5/视觉离屏降级必须在脱敏轨迹中产出可按统一 `trace_id`（及跨进程 `gwRequestId` / `roundIndex` / `attempt` / `purpose`）串联的确定性结构化记录，支撑离线回放、跨进程瀑布还原与 G1–G5 硬门禁断言；
2. 观测与日志写入基础设施（含文件轮转、环形缓冲、IPC 汇流与遥测上报）发生 I/O 或序列化异常时必须完全隔离降级，严禁改变任何业务状态机转移、权限裁决或阻断 `AgentTurn`。

<!-- REQ_MAP
req_id: REQ-AG-007
target_type: RULE
target_id: BR-AG-OBS-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-007
target_type: RULE
target_id: BR-AG-OBS-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-021
target_type: RULE
target_id: BR-AG-OBS-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AG-021
target_type: RULE
target_id: BR-AG-OBS-003
status: mapped
-->

<!-- RULE
rule_id: BR-AG-STATE-004
主链路: AG-TURN
域: STATE
-->
待裁决决策必须与所属会话/回合绑定：同一决策不得重复裁决；裁决后必须推进对应动作并投影到 store；资源组恢复只在原始 workspace 作用域内进行，恢复失败必须回到可重试状态并保留已完成子步骤，不得静默丢弃；创建文档预览失败必须补偿（回滚预览态）并显式报告。

<!-- RULE
rule_id: BR-AG-DATA-011
主链路: AG-TURN
域: DATA
-->
BYOK 密钥与模型目录以服务端/本地加密存储为真源：上传与删除必须立即生效且任何响应都不回显明文；模型列表与提供商清单必须来自同一目录投影；连接测试必须使用真实凭据但不得落盘明文；assist 结束时不得遗留测试态或临时凭据。

<!-- RULE
rule_id: BR-AG-PERSIST-002
主链路: AG-TURN
域: PERSIST
-->
Composer 输入草稿按 `workspace + session` 维度本地持久化，不进入对话历史、不上行云端；读取必须容忍损坏数据并回退为空草稿；清除必须幂等；草稿不得包含凭据明文。

## 变更记录
| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v3.04 | AG-OBS-M0-01：新增 §15 全栈观测隔离、强制脱敏与全能力审计留痕，登记正式规则 `BR-AG-OBS-002`（四轨隔离、白名单脱敏、Track B 编译期禁入 Release、`eval-trace` 发布拦截、Track D 生产默认关闭 Opt-in）与 `BR-AG-OBS-003`（全能力跨端关联留痕与观测零副作用契约）及 `REQ-AG-007`/`REQ-AG-021` 映射。 |
| 2026-12-04 | v3.03 | 代理权限记忆收敛：新会话不再沿用最近选择，固定回落 standard；偏好形状去掉 last、只按会话恢复；同步 REQ-AG-024/A9-5 与实现/测试。 |
| 2026-12-03 | v2.97 | 代理权限记忆（人类决策）：§13.3 的“重启回落 standard”改为按会话恢复用户显式选择、新会话沿用最近选择；新增 §13.4 本机偏好持久化契约（`binder.ag.permission.v1`、损坏/非法回落、仍受后端硬门禁约束）。 |
| 2026-12-03 | v2.96 | 代理权限分级配置 G2：注册术语 `TERM-AG-032 (AgentPermissionLevel)`，新增 §13（`readonly`/`standard`/`autonomous` 三档矩阵叠加 `SideEffectTier` × `ActionPolicyEngine`、自主档保留 `DiffCard` 边界、`explicit_delete_authorized` 三条硬护栏与会话生命周期回落契约）及 `REQ-AG-024` 映射。 |
| 2026-12-03 | v2.95 | 通用多模态附件 G2：注册术语 `TERM-AG-031 (ModalitySupport)`，新增 §12（四层模型模态能力解析与 1×1 视觉探针自学习 `BR-AG-DATA-019`、首轮多模态装配/跨回合卸载/受控插入与保存闭环 `BR-AG-DATA-020`）及 `REQ-AG-023` 映射。 |
| 2026-11-28 | v2.94 | AGENT-ACTION-ENGINE-V2 G2：注册术语 `TERM-AG-028..030`（`SideEffectTier`/`ActionPolicyEngine`/`DeferredActionDiscovery`），新增主链 `AG-ACTION-ENGINE`（active，P0）、规则 `BR-AG-VERIFY-003`（3 条硬门禁 × 四级副作用矩阵）与 `REQ-CORE-016/022`、`REQ-AG-021` 映射。 |
| 2026-11-27 | v2.93 | AGENT-VISUAL-WORKBENCH G2：注册术语 `TERM-AG-024..027`（`UiSnapshot`/`LayoutAudit`/`VisualCapture`/`VisualSelfCheck`），新增链路 `AG-VISUAL-WORKBENCH`（planned）、四档授权规则 `BR-AG-VERIFY-002` 与 `REQ-CORE-022`/`REQ-AG-019`/`REQ-AG-020` 映射。 |
| 2026-11-23 | v2.92 | DOC-SYNC：修正 §8 导语（REQ-AG-010/012/018 已 active）；补充 Phase 1 工具循环加固/平台层与 Phase 2 全量 27 工具技术设计基线。 |
| 2026-11-23 | v2.91 | Phase 2 受控格式转换提案（REQ-AG-012）：新增 BR-AG-DATA-016 与 REQ_MAP，定义 propose_format_convert（TXT <-> Markdown 目标副本 CreateDocumentBundle + 有损说明）。 |
| 2026-11-23 | v2.90 | Phase 2 受控网络研究（REQ-AG-010）：新增 BR-AG-DATA-015 与 REQ_MAP，定义经云网关代理的 web_search / web_fetch 只读工具、客户端+服务端双重 SSRF 守卫、跨源重定向阻断与 EvidenceLedger 来源溯源。 |
| 2026-11-17 | v2.89 | M2 意图识别与目标范围收敛：在 `_binderTurn` / `IntentResultV2` 引入 `editGranularity`（`micro_edit | local_polish | structural_refactor | long_continuation`），驱动 PromptManifest 路由收窄、提示词策略裁剪与已验证选区先读豁免，防止过度读取与过度确认；修正 v2.87 与代码不一致的 `_binderTurn` 免除描述。 |
| 2026-11-14 | v2.88 | UI 契约修订（原型 docs/binder_ui/agent-orchestration.html）：允许复杂任务展示常驻编排坞（默认折叠、只读 TaskRun 投影，不设自动继续开关与暂停/恢复）；运行中 Composer 主按钮原位切换为「停止」并经 ag_cancel_turn 结算 TaskRun；补齐失败/中断恢复位与状态色语义（执行中绿 / 等待琥珀 / 失败红 / 结束中性，路线修订用中性色，完成步骤禁用删除线）；等待原因与 DecisionBar 去重、输入与主按钮同源门控。 |
| 2026-11-13 | v2.87 | AG-BASELINE-CONVERGENCE-01：收敛 Agent 1.0 极简基线——协议零封套化、`write_content` 并入 `propose_edit`、单 Turn 内置预览同步握手与 `read_ctx` 原地刷新、下线前端伪造 Prompt 跨 Turn 续跑，代码与提示词同步净化。 |
| 2026-11-01 | v2.86 | PI-AG-TASKRUN-27：仅 awaiting_ack 阻止完成；interrupted 可凭 checkpoint/锚点恢复；acknowledged 不参与完成判定。 |
| 2026-11-01 | v2.85 | PI-AG-DEADLOCK-26：锚点注入先释放 DB 锁再 record_internal，避免自锁。 |
| 2026-11-01 | v2.84 | PI-AG-LENGTH-25：单次输出预算全回合注入；AG_GW_STREAM_INCOMPLETE(length) 缩小批次重试一次。 |
| 2026-11-01 | v2.83 | PI-AG-TASKRUN-24：内容提案前建立 TaskRun；checkpoint 必需；partial 结算 active 不 failed。 |
| 2026-11-01 | v2.82 | PI-AG-PROMPT-23：模型 facts 投影去除 proposalFacts 与 pendingPreviews 生命周期字段；提示词/工具描述去生命周期化。 |
| 2026-11-01 | v2.81 | PI-AG-CONTEXT-22：自动续跑强制包含 active target 快照；启动前等预览 draftApplied；空上下文不启动模型。 |
| 2026-11-01 | v2.80 | PI-AG-TASKRUN-21：预览 ack 与 TaskRun 执行解耦；partial 自动续跑；接受/保存只改变卡片/磁盘状态。 |
| 2026-11-01 | v2.79 | PI-AG-TASKRUN-20：新目标开始前收束旧非终态 TaskRun 为 interrupted；前端按需核验 active TaskRun；预览续跑退回 TaskRun 续跑。 |
| 2026-11-01 | v2.78 | PI-AG-STREAM-19：网关连接失败一次重试；RoundOutcome::Failed 进入客户端重试判定。 |
| 2026-11-01 | v2.77 | PI-AG-STREAM-18：deepseek-flash stream idle 90→300s；网关重启；round deadline 保持 1200s。 |
| 2026-11-01 | v2.76 | PI-AG-STREAM-17：恢复 write_content 单次 24 块载荷边界；拆批不阻断同回合后续批次。 |
| 2026-11-01 | v2.75 | PI-AG-LIFECYCLE-16：写入前校验失败映射 NotStarted 并兼容旧 Unknown；提示词去除生命周期复述。 |
| 2026-10-31 | v2.74 | PI-AG-PROPOSAL-FREEZE-15：删除 proposal 后 tools_frozen；同回合可继续提交后续批次；提示词禁止以“等待接受”停滞。 |
| 2026-10-31 | v2.73 | PI-AG-LIMIT-REMOVE-14：删除模型轮次/只读/写入/纠错/收尾额度、budget_exhausted 与预算事件字段；仅保留上下文/原子操作/副作用边界。 |
| 2026-10-31 | v2.72 | PI-AG-CONTINUATION-13：新消息“继续/接着/续写”接回 active TaskRun；预览 ack 在父回合终态后排队续跑；提示词不再要求先接受 pending 卡。 |
| 2026-10-31 | v2.71 | PI-AG-CONTINUATION-13：连续 Proposal 多批 pending 卡并存，后预览不自动失效前卡；预算行增加执行轮次，TaskRun 在待预览时保持 active，轮次耗尽自动续跑。 |
| 2026-10-31 | v2.70 | PI-AG-EFFECT-12：write_content 产生 PendingDiff 时回执改为 proposal_created；已结算 unknown 的 pending_diff 经 saved/rejected/expired 收敛后释放写入守卫，避免跨回合永久 AG_EFFECT_PENDING。 |
| 2026-10-31 | v2.69 | PI-AG-METRICS-11：新增内部 `turn_metrics` 与 `task_anchors_injected` 事件（读写剩余、轮次、预览块数、锚点注入数），不进入模型上下文、不改变终态。 |
| 2026-10-31 | v2.68 | PI-AG-CONTROL-10：控制冲突错误给冲突字段与脱敏期望/实际（枚举/数量；文本省略）及修正建议；当前文档版本只以 currentDocument 为权威，其他资源版本不作锚点。 |
| 2026-10-31 | v2.67 | PI-AG-ANCHOR-09：TaskRun 增 verified_anchor 控制摘要（身份/类型/指纹/基线，无正文），同块去重、最多 20 条；仅在版本与哈希匹配时向后续片段注入，不构成授权。 |
| 2026-10-31 | v2.66 | PI-AG-BUDGET-08：执行策略拆为只读 100 / 写入 5，读写独立扣减；TaskControl 不计写入；模型可见额度收敛为单行且按剩余轮次折算只读，CapabilityGrant.budgets 不再进入模型上下文；收尾记录改用 remainingReadCalls/remainingWriteCalls。 |
| 2026-10-30 | v2.65 | 补齐 BR-AG-STATE-002 的同批多 ToolCall 语义：中间项经 nextToolCall 保持同一 SM-AG-02 激活，最后一项 recorded 后回归 Assembling，禁止直接改写状态绕过转移引擎；与 A-AG-M-S-01 v2.37 的 nextToolCall 转移同步。 |
| 2026-10-30 | v2.64 | 继续细化 turn_tool_loop：新增 BR-AG-DATA-013（控制封套终态前置校验）并抽出 validate_round_response；把重复的 Intent/TaskRun 投影收敛为 apply_control_and_observe（BR-SYS-STATE-008），把 ProjectReport 派生收敛为 emit_project_report（BR-AG-OBS-001）；修正裁决停放失败取消事件使用真实 turn_state；不改变授权、工具执行、裁决与保存语义。 |
| 2026-10-30 | v2.63 | AG-TOOL/AG-TURN 规则细化：新增 BR-AG-DATA-011（ToolCall 回执身份与工具结果回注）、BR-AG-DATA-012（修改建议结果投影）、BR-AG-STATE-005（额度收尾与终态结算），对应 turn_tool_loop 三个独立生产块；不改变执行、授权、确认与保存语义。 |
| 2026-10-28 | v2.62 | 模型可恢复错误按控制封套和参数独立有限计数，仍受总调用预算；只读续页改用绑定路径/版本的单游标。 |
| 2026-10-26 | v2.61 | 零字节 TXT 的显式创建例外：仅单文件 createEmpty=true 且省略初始内容，沿原资源计划/确认/重验链创建，不产生初始内容 Diff；其余新文档仍需冻结非空内容。 |
| 2026-10-23 | v2.60 | 统一回合冻结执行额度12/16/2及2次收尾预留；动作交接前置纠错与显式阶段结果，保留授权和未知效果边界。 |
| 2026-10-07 | v2.59 | 通用写能力接拥有生命周期的执行端口；30 秒等待期限、非阻塞取消、迟到效果独立核对及防重放；同步专业操作不承诺强杀/回滚，不改变编辑器或 DOCX 路线。 |
| 2026-10-06 | v2.58 | 经人类确认同步 ENT/SYS：明确授权拒绝与认证/门禁调用失败分离，均禁止后续模型调用，保留执行证据且新请求重新裁决。 |
| 2026-09-15 | v2.57 | P00：确认 Binder 独立验证运行边界；定义 v2 资源身份先行、按需专业快照及 revision，保留 v1 兼容、LogicalState 真值、授权/裁决/保存边界；仅设计，尚未证明生产实现。 |
| 2026-09-04 | v2.56 | AG-ADAPTIVE-RUNTIME-DOC-NAME-01：仅将 §7.2.1 的 TurnEvent 持久化表名、基线列和删除语义对齐至共享数据结构唯一真源 `agent_turn_events`；不新增需求、规则、功能或逻辑。 |
| 2026-09-03 | v2.55 | AG-ADAPTIVE-RUNTIME-DESIGN-01：IntentResult 改为模型驱动可修订语义投影并移除授权；CapabilityGrant 改为逐工具按硬事实计算；TaskRun/TaskPlan/TaskStep 投影化；注册 TurnEvent/EvidenceLedger；ProjectReport 改由真实证据派生并移除 report_project 完成门。 |
| 2026-09-01 | v2.54 | AG-MAPPING-REGISTRY-CLOSURE-01：同步四条 DESIGN_PENDING 需求的 deferred 状态；REQ-AG-009 补充映射到 Agent 1.0 共享运行时对象专门约束 X-SHARED-002，不新增业务规则。 |
| 2026-08-29 | v2.52 | AG-CONFORMANCE-CODE-S4A：注册 TERM-AG-020 AgentContextFacts / TERM-AG-021 ProjectReport、BR-AG-DATA-008 / BR-AG-OBS-001 与 REQ-AG-009 完整映射；冻结版本化编辑器事实、独立 Prompt 层、只读读取证据账本及 report_project 失败关闭契约。 |
| 2026-08-31 | v2.53 | AG-DOC-CONSOLIDATION-01：收敛 Agent 1.0 设计边界；Build/CBT 只作 P2 未来 Profile，禁止自动记忆/知识库/模板写入、检索和注入；按四台状态机建立当前映射，REQ-AG-010/012/014/016 明确保持 DESIGN_PENDING，不伪造设计闭环。 |
| 2026-06-11 | v1.0 | 初版（AG G2 首件，P3 G2 起步）：AG 规则 SSOT——代理回合生命周期与产出唯一出口、门禁前置承接（无绕过路径）、回合历史本地持久化原则、工具调用循环（注册/权限/上限/写盘禁令）、上下文组装（来源限定与裁剪优先级）、内联辅助与自动补全（节流/门禁/装饰层/采纳即编辑）；注册链路 AG-TURN/AG-TOOL/AG-ASSIST（均 P1）、规则 6 条、约束 X-FORBID-006、术语 TERM-AG-001~004（AgentTurn/ToolCall/InlineAssist/Autocomplete）；REQ_MAP（REQ-AG-001~005）；债务（工具清单/历史表列/节流参数/CBT 接管延后记明） |
| 2026-06-12 | v1.1 | Q5 澄清项留痕（人类指示后续细化）：§10 债务新增「单文档回合的跨文档产出边界待裁定」（倾向限定当前文档、跨文档升级 CBT，G3 前与 DE 联合裁定） |
| 2026-06-24 | v1.2 | 接入 L3 细化 A-AG-M-T-02（提示词架构迭代版）并做职责去重：§5.1 增「L3 细化与版本优先」声明；上下文注入层表格行去除旧裁剪排序「显式 @mention > 记忆/知识 > 当前文档」（将当前文档排最低，与当前轮次原则冲突），改委派 M-T-02 BR-AG-DATA-005（当前文档 P0 永不截）；BR-AG-DATA-002 移除内嵌裁剪优先级排序、收敛为只锁组装骨架（分层/顺序/三类回合），截断序统一归 BR-AG-DATA-005，消除「功能重合·术语不同」的逻辑重复；冲突一律以 M-T-02 为准 |
| 2026-07-03 | v1.3 | 批B 样式操作语义承接（A-ED-X-L-02 PI-ED-11 文档先行，人类裁定 D-3，ED 窗口执笔·追加型最小修订）：BR-AG-STATE-003 规则文本增补——用户显式触发的内联样式操作（StyleOp）视为用户编辑直改；回合产出的样式修改一律经 DE diff 裁决（X-FORBID-006/BR-ED-DATA-005），不得借内联语义绕过裁决 |
| 2026-07-04 | v2.0 | 术语沿革澄清与双模式定义回写（人类三轮陈述+裁决）：①TERM-AG-003 zh 内联辅助→**局部修改**（选区/光标两态、弹窗多轮、不持久化）、TERM-AG-004 zh 自动补全→**辅助续写**（快捷键手动触发、单候选 50–100 字），en 均不变，旧 zh 入 forbidden；②新增 TERM-AG-006 编辑模式 EditMode / 007 构建模式 BuildMode / 008 代理编辑 AgentEdit（AI 编辑三层第三层，「对话编辑」退役为禁用别名）；③BR-AG-DATA-003 重写：废止单文档铁律，默认当前文档+显式指向可跨/新建，升级判据换轴「项目级构建意图」（同窗口实现、两模式互相复用能力）；④BR-AG-STATE-003：手动触发+防抖/防重、局部修改多轮、辅助对话不持久化；⑤BR-AG-STATE-002/X-FORBID-006：范围限定文档内容写入，文件树操作（移/重命名/建夹）直接执行、删除须确认；⑥模块正式名「代理（Agent）」 |
| 2026-07-08 | v2.1 | 引用令牌消费侧扩展：BR-AG-DATA-001 明确 AG 上下文组装接收 REF ReferencePayload，覆盖 @mention、拖拽/粘贴与显式资产快照；AST/KB/TPL 仍负责生成/筛选/管理，AG 只消费显式引用 |
| 2026-07-09 | v2.2 | 明确代理回合产出的 DiffCard 必须携带 sessionId/turnId/assistant 消息锚点，渲染在对应 AgentTurn 信息流内，不再作为会话底部全局沉底列表 |
| 2026-07-16 | v2.3 | 细化 AG-ASSIST：辅助续写改为 3 候选，latest-wins 覆盖旧请求；局部修改光标态为插入，多轮只传上一轮候选结果与新指令；候选呈现归 ED 装饰层/overlay 语义，结果返回与采纳前校验文档/block/字符锚，每次真实模型调用前均经服务端或网关 gate |
| 2026-07-16 | v2.4 | 补充 AG-ASSIST 前端触发与定位约束：快捷键需在编辑器宿主/窗口 capture 阶段兜底拦截并读取当前 ED 上下文；候选 overlay 锚点按编辑纸张可视区钳制，避免快捷键被外层事件路径吞掉或弹窗错位 |
| 2026-07-16 | v2.5 | 修正局部修改弹窗激活态快捷键语义：再次触发 `Cmd/Ctrl+K` 为放弃本次修改并关闭弹窗，不重开目标、不发起新请求 |
| 2026-07-18 | v2.17 | 加固已打开文档读取门禁：AG 回合与只读工具统一使用 AgentReadContext；OpenDocSnapshot LogicalState 覆盖 active/open session，未打开文档才读取 DiskState；ReferencePayload.selection 发送时校验 |
| 2026-07-16 | v2.6 | 补齐 Agent 文件整理结构工具契约：`move_doc`/`create_folder` 作为 StructureWrite 工具经 WS 边界直接执行并回注；内容修改继续唯一走 `propose_edit`→DE；删除类工具等待用户确认链路，不注册给模型 |
| 2026-07-16 | v2.7 | 续修 AG-ASSIST 技术约束：默认 450ms 防抖、严格 3 候选、触发锚前后文指纹校验、overlay 键盘焦点/输入法保护，以及前端终态回写 SM-AG-03 |
| 2026-07-16 | v2.8 | 明确 Assist 提示词分离：辅助续写与局部修改必须按 assist_kind 使用不同 system prompt，Agent 编辑继续使用 `SYSTEM_PROMPT_CHAT` |
| 2026-07-16 | v2.9 | 修正 AG-ASSIST 视觉定位策略：区分逻辑锚点与视觉锚点，辅助续写/局部修改分别按光标或选区矩形相邻放置并支持上下翻转，避免浮层被纯钳制到编辑器边缘 |
| 2026-07-16 | v2.10 | 修正 AG-ASSIST 右侧边界：视觉边界叠加 editor-host/center 可见右边界，辅助续写靠右时提前切换 end 对齐，避免被右侧代理编辑面板遮挡 |
| 2026-07-16 | v2.11 | 补充 AG-ASSIST 交互锚生命周期：浮层打开后点击外部、移动光标或改变选区即视为用户放弃，关闭浮层并丢弃已返回/后续返回内容；用户放弃回写 dismiss，结构定位失效回写 anchor_lost |
| 2026-07-16 | v2.12 | 修正 AG-ASSIST 缩放定位模型：视觉锚跟随缩放后的光标/选区，浮层布局边界改为未缩放的 editor-paper/editor-host 可视区，滚动/缩放/resize 后重算位置 |
| 2026-07-17 | v2.13 | 闭合 BR-AG-PERSIST-001 具体模型：新增 TERM-AG-009 代理编辑会话；锁定 completed/error/cancelled/gate_rejected/draft 全状态保留、激活会话 eager-load 其余懒加载、工具摘要只读、Diff 引用不存快照、app data workspace.db 存储与 200MB 软归档 |
| 2026-07-18 | v2.16 | 补齐用户删除历史会话约束：历史列表每个会话行提供删除按钮，`ag.delete_session(session_id)` 仅删除当前 workspace 指定会话的 AG 会话/回合/payload 持久化记录，不删除 DE pending diff 本体；代理回合进行中禁用删除以避免异步保存回写 |
| 2026-07-16 | v2.13 | 修正 AG-ASSIST 稳定定位模型：撤销运行时 DOM 测量反向驱动状态，改为静态尺寸估算 + 滚动/缩放/resize 简单重定位，优先保证浮层稳定显示 |
| 2026-07-16 | v2.14 | 修正 AG-ASSIST 辅助续写失败态：候选不足 3 条不展示半候选、不允许采纳，但保留轻量空态，避免生成失败被误认为快捷键无效 |
| 2026-07-17 | v2.15 | 收敛 AG-ASSIST 唯一实现映射链：Editor、assistStore、agService、后端 request_assist、overlay 均须承接规则；failure_reason 不得在前端链路被吞掉 |
| 2026-07-28 | v2.18 | BDocx TableCellShading：工具循环补充 `list_tables→table_ops` 受控链，锁定 `set_cell_background` 的基准、能力、坐标、合并锚校验及只生成 Diff 的边界。 |
| 2026-07-28 | v2.19 | 接入 A-SYS-I-P-04 BDocxCapabilityManifest：提示词、工具 Schema 与 PendingDiff 前校验使用同一版本/hash，明确静态能力与当前表格动态能力分层。 |
| 2026-07-29 | v2.20 | BDOCX-IMAGE-AGENT-EDIT-01：工具循环新增 `list_images→image_ops`，锁定活动会话、Block/图片实例、workspace 来源哈希、只生成 Diff 与项目源文件保护。 |
| 2026-07-29 | v2.21 | BDOCX-IMAGE-ADVANCED-AGENT-OPS-01：list_images 增加稳定图片身份和动态操作边界，image_ops 开放受控缩放、上下移动和独立段落对齐。 |
| 2026-07-30 | v2.22 | 图片代理编辑闭合审计：同步同图 resize/layout/move 原子组合与 delete 独占，补齐 import_image_asset、edit_blocked、非视觉识别和源文件不搬移边界。 |
| 2026-07-30 | v2.23 | AG-RICH-BLOCK-STRUCTURED-EDIT-01：富文档普通内容写入改为活动 ProseMirror 层级快照 → block_ops → 后端批校验/补齐 beforeNode → ED 单事务；container/atom 只读，HTML 字符串替换与整篇替换在富文档生成前拒绝。 |
| 2026-08-06 | v2.24 | MODEL-CONFIG-01：新增 §6.1 模型注册表与能力偏好（AG-MODEL-CATALOG 链路、BR-AG-DATA-006 来源分层、BR-AG-DATA-007 能力偏好解析）；TERM-AG-010 预设模型；REQ-MAP REQ-AG-006 映射；客户端仅保存标识符不保存密钥（X-FORBID-001）不变 |
| 2026-08-07 | v2.25 | MODEL-CONFIG-TERM-01：TERM-AG-007 中文称呼「构建模式」更名「代理构建」（en BuildMode / term_id 不变），旧称退役为禁用别名；正文 BuildMode 指代同步 |
| 2026-08-07 | v2.26 | AG-MSG-RENDER-01：新增 §3.2 消息流渲染与时序（BR-AG-UI-001，AG-TURN 展示子域）与 TERM-AG-011 消息片段（MessageSegment）；BR-AG-STATE-001 增补 DiffCard/ToolCallCard 按事件时序内嵌语义；BR-AG-PERSIST-001 增补 `assistantMessage.segments[]` additive 结构（旧记录降级沉底）；REQ_MAP REQ-AG-001→BR-AG-UI-001 |
| 2026-08-08 | v2.27 | 定义 agent-edit-1.0 Runtime Profile；新增 TERM-AG-012 IntentResult，并将逐回合工具允许集/注册不等于授权收敛进 BR-AG-STATE-002、Prompt 可信边界收敛进 BR-AG-DATA-002；加固 BR-AG-STATE-001 唯一终态/真实取消、BR-AG-VERIFY-001 真实服务端 GateOutcome和新建文档空基准提案；1.0 关闭 AST/KB/TPL 自动供给与自动记忆写回 |
| 2026-08-09 | v2.28 | AG-PROMPT-STRUCTURE-FIX-01：§5.1 登记实现装配以 LayerKind 枚举为唯一真源（固定层序 System→RuntimeControl→IntentHint→CurrentDocument→Reference→History→CrossDocHistory→User），RuntimeControl 独立结构化消息、历史聚合单块、版本 hash 派生、预算统一口径、审计读 layer；不改变 BR-AG-DATA-002 骨架语义 |
| 2026-08-11 | v2.34 | AG-TASK-01：§5.1 登记多提案批次衔接 + block_ops 删除——delete_node（content 原子块/reverse 恢复）、单回合 ≤5 批、batch 元数据落库与接受衔接、DiffCard 批次徽标/删除渲染、单批上限 24→32；语义详见 A-AG-M-T-02 §4 |
| 2026-08-14 | v2.37 | AG-1.0-DOC-CLOSURE-DCLOSURE-01：§5.2（BR-AG-STATE-004）补 1.0 关闭处置登记——memory_link.rs / ast capture 自动写入实体保留但未接回合链（仅测试引用），与 A-AST-M-T-01 §4.1 关闭语义一致，后续 profile 启用时须按本规则异步接线。 |
| 2026-08-15 | v2.38 | AG-1.0-DEBT-CLEANUP-01：UNC-22 移除旧 dispatch `ag.start_turn` 桩（注册/分发/route 三处；前端唯一入口独立 async `ag_start_turn` + Channel 不变）；UNC-13 确认 workspace-only 旧路径 persist_turn/recover_turns（turn.rs）**无生产调用方**（仅自身测试），标记退役保留代码（新路径 ag.history list_turns/save_turn + AgentSession 为唯一恢复路径）。 |
| 2026-08-15 | v2.39 | AG-1.0-TASKRUN-REWORK-REQ-01：登记 TERM-AG-017（DecisionRequest 任务级裁决请求）/ TERM-AG-018（TaskPlan 任务计划）；三层分离、确认 gate、片段执行现由本文 §7.2 与 A-AG-M-S-01 §2.2 持有。 |
| 2026-08-15 | v2.40 | AG-1.0-TASKRUN-REWORK-DESIGN-01：新增 §7.2 TaskRun 编排重构契约——数据契约（迁移 v12：task_plans / task_plan_steps / decision_requests；task_runs 语义修正）、事件契约（step_progress / decision_request_proposed / decision_request_resolved；diff_proposed 不驱动 TaskRun）、UI 契约（移除顶部卡、底部当前动作状态条、DecisionRequest 卡）。 |
| 2026-08-15 | v2.41 | AG-1.0-TASKRUN-REWORK-IMP-RUNTIME-01：实现 §7.2 运行时/数据层——迁移 v12 三表（task_plans/task_plan_steps/decision_requests）；types 增 DecisionRequestV1/TaskPlanV1/TaskPlanStepV1；task.rs 增 propose_decision/resolve_decision/has_pending_decision/pending_decision/latest_pending_decision_for_session/create_plan/list_plans_by_run；begin_turn 不绕回 waiting_confirm；settle_turn 按未决 DecisionRequest 判定 WaitingConfirm（去除 has_pending_proposal）；lib.rs 回合入口 gate（AG_DECISION_PENDING）+ ag.propose_decision/ag.resolve_decision IPC + StepProgress 事件；ipc AgTurnEvent 增 StepProgress/DecisionRequestProposed/DecisionRequestResolved。 |
| 2026-08-15 | v2.42 | AG-1.0-TASKRUN-REWORK-IMP-UI-01：实现 §7.2.3 UI——移除顶部 TaskRun 卡（TaskRunCard 删除）；信息流底部实时当前动作状态条（step_progress→agStore.currentAction）+ DecisionRequest 卡（裁决 confirm/cancel→ag.resolve_decision）；回合终态清 currentAction、待裁决跨回合保留（三层分离）；agRuntime +2。 |
| 2026-08-15 | v2.43 | AG-1.0-TASKRUN-REWORK-PROMPT-01：prompts.rs 文案修正——DiffCard 只确认修改内容、任务级确认走 DecisionRequest（删"接受/拒绝即人类确认"总括）；同一执行片段内连续多张 Proposal（去跨轮分批诱导）；同文档 Diff2 基于前卡成功预览后 LogicalState、前卡失效不形成补丁栈。 |
| 2026-08-15 | v2.44 | AG-1.0-TASKRUN-REWORK-CONTINUE-01：auto-continue（确认后自动续片段）——resolveDecisionAndContinue（confirm→自动 startTurn 续片段、MAX=3 防死循环、手动发送重置计数；cancel 终止）；DecisionRequest 卡"确认并继续"；TaskPlan 呈现——ag.list_plans/ag.create_plan IPC + TaskPlanView/AgSession.taskPlans + PlanCard（步骤/依赖/游标/确认点/授权）。 |
| 2026-08-15 | v2.45 | AG-1.0-TASKRUN-REWORK-INTENT-01：IntentResult 复杂目标 → 自动 TaskPlan——is_complex_target 判定（写意图 + 多文档 或 单文档整篇信号）；回合内 intent_result 后接线（build_task_plan：每文档读取→生成建议/确认点，read→propose 依赖；同 run 已有计划不重复建）；前端 listPlansByRun snake→camel 映射 + refreshSessionPlans（done/error 后刷新）。 |
| 2026-08-15 | v2.46 | AG-1.0-DECISION-CARD-01：任务裁决卡重构——独立固定裁决区（DecisionBar，Composer 上方，任务暂停等决策；类型化选项：permission 允许本次/拒绝、plan_choice 等确认并继续/取消）；输入门控（pendingDecision 时手动发送拦截 + startTurn 前端 gate，auto-continue 除外）；纯确认/拒绝短词 intent 降权 Answer（不落入 general 档 Edit 强制工具）；提示词强化删除走 delete_doc/delete_folder（禁止 replace_document 清空代替删除）。 |
| 2026-08-21 | v2.47 | 工作区资源操作基线重构：BR-AG-STATE-002、X-FORBID-006 与 TaskRun 契约改为 WorkspaceOperationPlan + DecisionRequest 前置裁决、确认后 WS 直接执行；资源操作不生成 DiffCard；CreateDocumentBundle 在资源创建后衔接普通内容 Diff；旧 AG_DELETE 链降为迁移债务。 |
| 2026-08-22 | v2.48 | WS-RESOURCE-WRITE-GUARD-01：移除「新文档以空基准 ChangeProposal 创建」旧表述——新建文档唯一入口为 plan_workspace_operation（CreateDocumentBundle 确认后建盘并投影初始内容 Diff）；propose_edit 目标必须已存在（内容 Diff 不得创建资源，X-FORBID-006，工具层路径级拒绝）。 |
| 2026-08-27 | v2.49 | AG-CONFORMANCE-GOVERNANCE-S1：收敛 AgentTurn 澄清为原回合 AwaitingClarification→Assembling，与 DecisionRequest、重试和 Assist 分界；明确新建文档唯一 CreateDocumentBundle 路径、简单目标不建 TaskRun/TaskPlan；资源意图可获得任务必要只读工具 + plan_workspace_operation，副作用路径不变；冲突旧实现登记移出 active 规范正文。 |
| 2026-08-28 | v2.50 | AG-CONFORMANCE-GOVERNANCE-S3D：注册 TERM-AG-019 显式编辑目标集；按 HD-S3D-01 锁定初始来源、同 AgentTurn 澄清追加、工具发现目标经 scope DecisionRequest 确认追加、TaskRun continuation 继承、CreateDocumentBundle 建盘后追加及集合外硬拒；read/search 与 cross_doc 均不是授权来源。 |
| 2026-08-28 | v2.51 | AG-CONFORMANCE-DESIGN-S3D-COMPANION：承接 HD-S3D-03 与需求提交 fed343a，修正 Runtime Profile 的显式引用只读旧概括；区分引用内容 data-only、用户引用身份目标授权元数据与写工具授权。 |
| 2026-08-14 | v2.36 | AG-1.0-D3-AG-REF-AST-RUNTIME-CONTRACT-01：注册 TERM-AG-013~016（RuntimeProfile/CapabilityGrant/TaskRun/TaskStep）；新增 §7.1 Agent 1.0 运行时契约落地（REQ-AG-007/015）——RuntimeProfile 入口校验、CapabilityGrant 五因素收窄、IntentResult 收敛、TaskRun 接力、StructuredVisibleEvent 不含内部推理、授权非来源声明。 |
| 2026-08-13 | v2.35 | AG-STRATEGY-05：BDocx 整篇改写收敛为无表格且无图片的动态条件并由服务端拒绝受保护/新引入结构；block_ops 同锚点顺序、后置校验与稳定 id reverse 闭合；proposal、编辑器预览、接受和保存的真实状态与最小运行事件对齐。 |
| 2026-08-11 | v2.33 | AG-CTX-01：§5.1 登记上下文管理重构——list_blocks 轻量投影、read_doc blocks 范围参数、移除工具结果截断、AG_EDIT_TOOL_REQUIRED 文案区分、查询动词→Search、整篇对齐检测、序列化瘦身；语义详见 A-AG-M-T-02 §4 |
| 2026-08-11 | v2.32 | AG-DOCX-RO-01：§5.1 登记原生 docx 只读——read_editable_snapshot 放行原生 docx 走 pandoc 转换链，source=doc_convert_readonly、editable_kind 覆盖 html（≠bdocx），结构性只读；propose_edit 仍拒绝、编辑器路径保持 DOC_NOT_BDOCX；语义详见 A-AG-M-T-02 §4 |
| 2026-08-11 | v2.31 | AG-R2-01：§5.1 登记整理复原综合修复——预算（工具结果历史压缩 + block_ops 单批上限 24）、意图（纠错语义词 + 疑问文档指涉→只读）、提示词（编辑当轮提案 + 顺序自查）、范围（workspace 内只读放宽 + 锚点矛盾校验）；语义详见 A-AG-M-T-02 §4 |
| 2026-08-10 | v2.30 | AG-INTENT-V3-01：§5.1 登记乐观授权——工具授予三分类固定（只读组无条件 + 提案组不落盘），意图识别退化为上下文注入器，识别失败不再零工具瘫痪；resolve_capability_grant 同步固定工具集，BR-AG-STATE-002 allowed_tools 逐字满足；语义详见 A-AG-M-T-02 §4 |
| 2026-08-09 | v2.29 | AG-INTENT-V2-01：§5.1 登记 resolve_intent_result（BR-AG-DATA-004）内部升级 Parsing→Adjudication 语义化判定；修复「改为红色」「创建md文档」误判 Answer；IntentResultV1 契约不变，IntentSignal 私有，语义详见 A-AG-M-T-02 §4 |
| 2026-11-20 | v2.80 | MODEL-CONFIG-DOC-SYNC-01：按当前实现补充桌面模型配置 UI 口径——BYOK 上送/截断脱敏 preview/删除、模型 key 按宽度截断、dev GW 诊断文案、弹窗无 Esc/焦点陷阱（P1 债务）；不改变 BR-AG-DATA-006/007 的密钥零残留与来源分层。 |
| 2026-11-23 | XLSX G2 | 新增标准 XLSX 工作簿技术规则与需求映射。 |
| 2026-11-23 | v2.81 | AG-V2-WAVE2-UI-SYNC-01：对齐 Agent-V2 / Wave 2+ 与信息流 P0–P2 基线——登记六边形纯内核 `ag/core/`（4 大 Trait 端口、`CoreTurnEngine`、无头 `model-io.jsonl` 回放与 6 类混沌回归）、`token_meter.rs` 真实 `promptTokens` 锚定、`compaction.rs` 统一 L1 JSON-aware 旧工具裁剪与 L2 写作 6 段式 LLM 摘要压缩（82% 阈值 + 400 溢出救场 + `Abortable` 即时取消）、`ag_steer_turn`/`SteerInbox` 运行中纠偏、`Retry-After`（秒数与 HTTP-Date，30s 封顶）与前端静默化自然语言信息流（RAF 2 帧合批、`useAgStoreSelector`、块级增量 Markdown、`ScrollFollow` 回到底部、失败重试 `retriedByTurnId` 与僵尸工具卡收敛）；补齐 9 个新增纯内核文件 `@GOV` 标注。 |
| 2026-12-03 | v3.01 | 内置地图引擎 M3：`interactive:true` 产出自包含交互片段（tooltip/缩放/平移/图例筛选），HTML 新增 `embed_html_asset`（仅 `.binder/assets/` 下 `.html`、≤2MB）。 |
| 2026-12-03 | v3.00 | 内置地图引擎 M2：PPTX `insertPicture.sourceRelPath` 落点与 HTML `embed_image`（桥接展开 data URL、8MB/仅图片/拒绝远程）落地；`visual.render_map` 返回 `insertHints`。 |
| 2026-12-03 | v2.99 | 内置地图引擎 M1 实现：`BR-AG-DATA-021` 规则登记、§14.4.1 实现状态（Rust 渲染器 + `visual.render_map` + 工作区资产 + DOCX imageBlock 落点）。 |
| 2026-12-03 | v2.98 | 内置地图引擎 G2 合规收敛：中国专题图因“编辑标准地图需送审、无自服务合规路径”首版不交付，只保留合规适配槽位与 fail-closed；§14.2/§14.5/§14.6 同步。 |
| 2026-12-03 | v2.97 | 内置地图引擎 G2：新增 §14（Rust 端离线地图渲染、分级设色/气泡/路线、DOCX/PPTX/HTML 三落点、天地图合规底图与审图号 fail-closed），并登记 REQ-AG-025 → `AG-ACTION-ENGINE`/`BR-AG-VERIFY-003` 映射；地图专属 `BR-AG-DATA-021` 随 M1 实现登记。 |
| 2026-12-04 | v3.02 | AG-SESSION-TURN-ISOLATION-01：§2.2 由“单执行槽”收敛为“同一会话单活、不同会话可并行”；前端回合态改为会话级 `activeTurns`/`pendingDecisions`/`currentActions`，解除旧会话对新建会话发送、排队、停止与裁决的阻断；后端 `active_agent_turns` 仍按 `session_id` 守卫同会话单活。 |
| 2026-12-05 | v3.03 | AG-DECISION-RECEIPT-01：TERM-AG-011 消息片段新增 `decision`（用户决策回执）；BR-AG-UI-001 要求确认/取消后把用户实际选择（选项/自由输入）内嵌于回合信息流，并随 `assistantMessage.segments` 持久化，不伪造 `role=user` 消息、不写入 prompt/history；补齐旧 payload 降级与 Rust `TurnSegment::Decision` 序列化契约。 |
| 2026-12-06 | v3.04 | AG-WAVE3-FIX-01：按人类裁决彻底退场 `ProjectReport`（`TERM-AG-021`）前端「覆盖核对」胶囊与前后端派生/发射逻辑，保留 `EvidenceLedger`（`TERM-AG-023`）作为 `BR-AG-OBS-001` 只读证据真源；术语条保留退场说明以兼容 SYS 历史线缆结构。 |
| 2026-12-07 | v3.05 | AG-EMB-01（具身能力 HAND-EYE / Wave 10）：注册 `TERM-AG-036` 渲染面契约（`SurfaceRenderContract`），承接 `AG-X-L-05 §6` 的顶层契约依赖倒置——分页几何真源由 DOCX/PPTX/XLSX/HTML/PDF/离屏各宿主主动注册 `getPageSlices`/`getCaptureTarget`/`waitRenderSettled`，具身层不再反向读取活跃编辑器实例与格式私有 DOM。 |
| 2026-12-08 | v3.06 | AG-VISION-OBSERVER-BRIDGE-01（方案 B）：注册 `TERM-AG-037` 视觉观察桥（`VisionObserverBridge`）——目录 `capabilities.observerBridge` 显式声明同 Key 观察器，`vision=false` 的纯文本主模型（`deepseek-v4-pro`）经只读观察把像素转译为 `[VISION OBSERVER — DATA ONLY]` 文本；强制 `thinking:disabled`、3 张/4 MiB/8 MiB/1200 tokens/30 s 硬预算，SM-AG-05 区分 `native_vision` 与 `observer_bridge` 准入，纯文本拒收不变量保持。 |
| 2026-12-09 | v1.7 | 新增 3 条规则（人类全批授权，GOV-RULE-PROPOSAL-03）：BR-AG-STATE-004 决策裁决与资源组恢复、BR-AG-DATA-011 BYOK 与模型目录、BR-AG-PERSIST-002 输入草稿持久化。 |
