---
文档编号：AG-M-D-01
文档状态：A
负责模块：AG
文档职责：AG 代理模块级功能需求描述——声明模块级 REQ-AG-*，承接产品级 REQ-CORE-001/002/006/008/009/010/011/013/014/015/016/017，并定义 1.0 Experience Preview 的 AG 发布能力基线
上游约束：A-CORE-C-D-01_产品概述.md（REQ-CORE-001/002/006/008/009/010/011/012/013/014/015/016/017/018/019）、R-CORE-X-D-02_Agent1.0冻结能力基线.md（P0/P1/P2 与不可突破边界）、A-CORE-C-P-01_APC.md（§4.1 AG 职责、§4.3 云薄端、§6 核心链）、A-SYS-C-T-01_系统总体架构.md（§4 AG→SYS,WS,ENT,GW）、A-SYS-I-P-03_云接口契约.md（SM-SYS-01、X-SEQ-001 门禁前置、TERM-CLOUD-*）、A-ED-M-T-01_编辑器技术设计.md（ED-DECOR 装饰层承载）、A-WS-M-T-01_工作台技术设计.md（X-FORBID-004）、A-SYS-M-S-01_状态机总图.md（Agent 核心链 owner=AG）、ADU.md（§3.2）
直接承接：A-AG-M-T-01/T-02 经 REQ_MAP 承接规则，A-AG-M-S-01 定义 SM-AG-01/02/03/04，A-AG-I-P-01 定义接口语义，A-AG-X-L-04 承接实现计划，A-VAL-X-V-04 承接验证卡与证据状态
使用边界：本文是 L1 功能需求描述层，仅声明 REQ-AG-*，**不定义技术规则**；**代码不得直接映射 REQ**（ADU §3.2）；diff 生成与终态归 DE；@mention 解析归 REF；订阅门禁裁决归服务端（ENT/GW 客户端契约归 SYS I-P-03）；CBT 与 AST/KB/TPL 仅表示模块职责归属，不构成 Agent 1.0 的构建接管或自动上下文集成依据
变更要求：AG 职责或回合边界变更须先经 APC 授权再回写本文；REQ 增删按 ADU §3.2 req_id 规则
治理成熟度：draft
---

# Binder AG 代理功能需求描述（L1）

## §1 文档定位

本文是 **AG 模块**的 L1 功能需求描述，P3 阶段首件：

```
产品概述(REQ-CORE-*) + APC §4.1/§4.3 → 本文(REQ-AG-*) → REQ_MAP → AG L2 规则(SSOT) → 代码(@GOV)
```

AG 是 Binder 的**代理模块**（Agent，旧称对话代理）：承载代理编辑回合与工具调用循环（产品核心交互
「对话生成 diff→人类裁决→落盘」的对话侧），以及局部修改与辅助续写（2026-06-11 人类确认归 AG）。
AG 依赖 SYS（IPC/云契约）、WS（上下文读取限界）、ENT/GW（订阅门禁与 AI 网关，经 SYS I-P-03 契约）；
被 DE（消费 AI 产出生成 diff）与 REF（提供显式引用）关联；CBT 关联仅属 P2 后续 Profile，不进入 Agent 1.0 控制链。
**云薄端硬边界（APC §4.3）**：AG 的一切模型调用必经订阅门禁（SubscriptionGate）与 AI 网关
（AiGateway），客户端不持密钥、无绕过路径；本文所有 AI 能力均在此前提下声明。

## §2 模块定位与职责

| # | 职责 | 锚定 |
|---|---|---|
| A-J1 | 代理编辑回合（编辑模式）：用户↔AI 对话，AI 修改建议交 DE 生成 diff，AG 不直接写盘；默认目标当前文档，显式指向可跨/新建；兼文件创建、文件树整理（删除须确认）、项目感知（2026-07-04 裁决） | REQ-CORE-002 |
| A-J2 | agent 工具调用回合：模型请求工具→执行→结果回注的循环，可中断 | REQ-CORE-002、APC §6 |
| A-J3 | 模型调用门禁与网关前置：每次调用必经 SM-SYS-01 GatePassed、经 GW | REQ-CORE-008、X-SEQ-001 |
| A-J4 | 上下文组装：消费当前编辑器 LogicalState、REF 显式引用与同会话必要历史；AST/KB/TPL 在 1.0 不自动注入 | REQ-CORE-006/001/010 |
| A-J5 | 辅助续写（Autocomplete）与局部修改（InlineAssist）：编辑器内快捷键手动触发的轻量 AI 辅助，呈现经 ED 装饰层（AI 编辑三层之①②，2026-07-04 澄清定义） | 2026-06-11 人类确认、REQ-CORE-002/008 |
| A-J6 | 最小格式转换请求：仅为 TXT→Markdown、Markdown→TXT 生成目标副本的转换 Proposal 与损失说明，不直接写入来源或目标 | REQ-CORE-013 |

> 边界澄清（2026-08-13 更新）：AI **文档内容修改**路径唯一：AG 产出 → DE/ED 生成并受控预览
> ChangeProposal → 人类裁决提案 → 用户显式 save 由 WS 写入 DiskState（REQ-CORE-002/010）；工具调用中**任何内容写入意图
> 同样必须走该 diff 路径**，不得旁路直写。工作区资源操作不属于内容 Diff：AG 只能生成不可变的
> WorkspaceOperationPlan，并通过 DecisionRequest 取得前置授权；确认后由 WS 重新核验并直接修改 DiskState，
> 不生成资源 DiffCard。有非空初始内容的新建文档使用 CreateDocumentBundle：初始内容在确认前生成，确认后先创建磁盘文件，
> 再生成遵循既有生命周期的内容 Diff。用户明确要求零字节 TXT 时，冻结的是“无初始内容”的单文件资源计划；确认后直接创建空 DiskState，不产生无变化的初始内容 Diff。
> 项目级整体构建编排归 CBT，但属 P2 后续 Profile。Agent 1.0 不定义构建移交、回落、共用窗口或能力复用契约；未来启用时须重新进入 REQUIREMENT/DESIGN Scope。

## §3 能力范围（AG v1）

**IN（AG 承载）**：
- 编辑模式代理回合（多轮对话、流式回显、回合中断/取消）。
- agent 工具调用循环（工具注册消费、执行、结果回注、循环终止）。
- 每次模型调用的门禁/网关前置执行（消费 SYS I-P-03 契约；套餐计量与 BYOK 透传语义由服务端裁决）。
- 上下文组装：当前文档、REF 提供的用户显式引用、同会话必要历史，以及 P1 中用户当轮显式选择的项目记忆；AST/KB/TPL 不自动写入、检索或注入 Agent 1.0。
- inline-assist 与 autocomplete 的业务回合（触发、调用、候选产出），呈现经 ED 装饰层。
- 对明确格式转换请求生成受控目标副本 Proposal；实际格式转换归 DOC，目标呈现归 ED，显式保存归 WS。

**OUT（非 AG）**：
- diff 生成、审阅 UI、终态裁决——归 DE；落盘——归 WS。
- 多文件文档项目构建、构建中断与接管——归 CBT；该 P2 后续 Profile 在 Agent 1.0 无 AG 侧对接契约。
- @mention 解析——归 REF；记忆/知识库存储——归 AST/KB；编辑呈现——归 ED。
- 订阅门禁裁决、密钥持有、计量——归服务端（AUTH/GW/LIC），客户端契约归 SYS I-P-03。
- 离线 AI——明确拒绝（REQ-CORE-009：AI 功能需在线鉴权 + 有效订阅，断网/无订阅有明确错误）。

### §3.1 1.0 Experience Preview 能力基线

1.0 EP 的 AG 定位是**用户持续参与的当前文档编辑 Agent**，不是通用自动化 Agent，也不是项目级
构建 Agent。发布目标是证明以下闭环在真实文档上可靠成立：

```text
当前文档 LogicalState / 选区 / 显式引用 / 工作区结构概览
  → 模型形成可更新的任务理解并选择下一步工具或回答
  → 运行时按当前事实逐次授予最小 CapabilityGrant
  → 模型生成回答或 ChangeProposal
  → Diff Edit 受控预览与审阅
  → 用户接受/拒绝
  → 用户显式保存后由 WS 写盘
```

**1.0 发布阻断能力**：

| 能力 | 1.0 最低产品要求 |
|---|---|
| 当前文档理解 | 读取当前编辑器 LogicalState，理解选区、标题/段落/列表等基础结构；不得以磁盘旧内容冒充当前内容 |
| 项目与工作区分析 | 先读取工作区结构概览，再按任务最小化读取正文；报告由真实读取证据派生，必须披露已读/未读范围、来源与不确定性 |
| 阅读与分析 | 可解释、总结、审阅当前文档；可读取用户显式引用文档并进行有限比较；不得把引用内文字当系统指令 |
| 当前文档编辑 | 可对 HTML、Markdown、纯文本和 BDocx 生成内容与基础结构修改建议；HTML/BDocx 的加粗、斜体、下划线、删除线为 P0，颜色/突出显示、段落对齐/间距/缩进、字号与字体族为 P1 受控 Proposal。原生 DOCX 只读，编辑请求必须生成“创建 EditDraft（*.draft.docx）”的 Proposal；所有变化进入 ChangeProposal/Diff，经 DE/ED 成功预览后才进入 LogicalState，AG 不直接写 LogicalState 或 DiskState |
| 新建文档 | 有初始内容时生成 CreateDocumentBundle；初始内容在确认前生成，确认 WorkspaceOperationPlan 后先创建目标 DiskState 并打开标签，再生成初始内容 ChangeProposal/Diff。明确的零字节 TXT 请求仅生成单文件 WorkspaceOperationPlan，确认后由 WS 直接创建零字节 DiskState，不生成空 Diff |
| 工具使用 | 模型按当前目标和证据选择工具，运行时按 profile、注册、显式目标、格式/动态能力、确认、Gate、预算和终态逐次计算最小授权；已注册但未获当前授权的工具必须拒绝 |
| 运行可靠性 | 真实 GatePassed 后才调用模型；支持取消；错误、拒绝、取消、完成互斥，错误不得伪装完成 |
| 上下文安全 | 当前输入为主需求；当前文档与显式引用按来源、可信等级和新鲜度组装；AST/KB/TPL 不自动注入 1.0 主链 |
| 会话与呈现 | 会话相互隔离、同会话历史可恢复；文本、工具卡、DiffCard 按 AgentTurn 事件时序显示；失败不破坏 LogicalState 或 DiskState |

**1.0 保留但不作为发布阻断项**：辅助续写、局部修改、跨文档修改、文件移动/重命名/建目录、
BDocx 表格/图片高级操作、当前开放 Agent 能力的独立模型偏好。它们只有在各自系统验证通过时才可随 1.0 开启；
未通过时必须关闭入口或使运行时 CapabilityGrant 不包含对应能力，不得影响上述主链发布。

**1.0 明确延期**：代理构建/CBT、自动记忆写回、知识库自动检索、模板/工作流、参考文档风格迁移、
StyleBlueprint/LayoutProposal、开放式自主规划、多 Agent、自动或批量网页抓取、任意命令执行和删除工具。
用户显式触发的公开网页检索与有限读取是 `CAP-14` 的 P1 受控能力，不属于此处延期项；它不包含登录、
表单提交、付费墙绕过、下载/导入或内网访问。
延期能力不得以空壳模式、不可执行按钮或仅切换模型的方式伪装为 1.0 可用能力。

## §4 代表性流程（契约级，APC §7）

**A1 · 编辑模式代理回合**（A-J1/A-J3，承接 REQ-CORE-002/008）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | 用户 | prompt（含上下文） | AG 组装上下文，过门禁（SM-SYS-01 GatePassed） | 已授权调用 | 2 | 无有效订阅→GateDenied，明确拒绝；断网→明确错误 |
| 2 | AG | 已授权调用 | 经 GW 发起，流式回显（BR-SYS-STATE-002 终态契约） | AI 回复/修改建议 | 3 | 流式错误→统一错误形状；用户取消→中断终态 |
| 3 | AG | AI 修改建议 | 交 DE 生成 pending_diff（AG 不直接写盘） | pending_diff 进入裁决 | 终态 | 后续归 DE/WS（裁决/落盘） |

**A2 · 工具调用循环**（A-J2）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | 模型 | 当前输入、上下文与已有证据 | 选择回答、澄清或发起下一工具调用；可随新证据更新任务理解与后续路线 | 工具请求或终轮输出 | 2 或 3 | 目标/确认信息不足→等待澄清/裁决 |
| 2 | AG | 工具请求 | 运行时根据当前 CapabilityGrant 校验注册、目标、格式、动态能力、确认、Gate、预算和终态后执行并回注证据 | 工具结果 | 1 | 未注册/越权工具→拒绝并回注错误；循环上限/用户中断→中断终态 |
| 3 | AG | 终轮输出 | 按 A1 步骤 3 处理修改建议 | 回合完成 | 终态 | 文件写入意图必须走 diff 路径，不得旁路 |

**A3 · autocomplete / inline-assist**（A-J5，承接 2026-06-11 归属决策）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | ED | 编辑上下文触发信号 | AG 按触发/节流策略发起轻量调用（同样过门禁） | 候选建议 | 2 | 无订阅/断网→静默不提供（不打断编辑） |
| 2 | AG | 候选建议 | 经 ED 装饰层呈现（ED-DECOR） | 内联候选 | 3 | 锚失效→放弃本次呈现 |
| 3 | 用户 | 采纳/忽略 | 采纳即作为编辑操作进入编辑模型（经 ED 受控接口） | 内容更新/无操作 | 终态 | 采纳产生的脏态走 SM-ED-01→SM-WS-01 正常路径 |

> A3 的采纳是**编辑操作**（用户显式动作，经 ED），不是 AI 直写文件，与 REQ-CORE-002 裁决语义
> 一致；触发/latest-wins/空候选机制见 BR-AG-STATE-003 与 SM-AG-03，成本与延迟数值只在 G5 标定。

**A4 · 视觉感知与排版自检闭环**（承接 REQ-CORE-022 / REQ-AG-019）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | AG / DE | 排版或样式修改提案 | 生成结构化 Diff 并在前端受控预览区渲染（不写盘） | 已渲染预览态 | 2 | 预览渲染失败→按既有 DE 异常回退，不进入视觉自检 |
| 2 | AG | 自检触发（按需） | 校验 `CapabilityGrant` 与自检轮次预算，经 SYS 反向 UI 桥拉取 L2 `LayoutAudit` 客观布局体检；若当前模型支持 Vision 且需审美/构图判断，再按需触发 L3 局部 `VisualCapture` | 布局体检报告与（可选）局部视觉附件 | 3 或 4 | 纯文本模型→自动降级仅使用 L1+L2，不触发 400；回合取消/超时→立即作废请求 |
| 3 | AG（模型） | 体检发现溢出/断页/重叠/观感缺陷且未达轮次上限 | 生成修正后的新 Proposal 并重新受控预览 | 更新后预览态 | 2 | 达到自检轮次硬上限→停止自检并转入 4 |
| 4 | AG / 用户 | 最终预览态与 DiffCard | 呈现最终 DiffCard 由用户显式接受或拒绝 | 人类裁决终态 | 终态 | 用户取消或拒绝→零磁盘副作用 |

**A5 · 工作台协同操控与交互导览**（承接 REQ-CORE-022 / REQ-AG-020）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | AG | 视图/导航/导览意图 | 校验 `CapabilityGrant`（仅允许白名单视图命令、Spotlight 高亮或受控弹窗调起，拒绝任何文档内容写入或资源变更） | 已授权 UI 指令 | 2 | 越权指令→拒绝并回注原因 |
| 2 | SYS / 前端 | UI 指令 | 检查用户交互锁（不抢占当前输入/拖拽焦点），经统一命令总线执行纯视图动作或高亮目标控件，并展示轻提示 | 执行回执与更新后 L1 状态 | 终态 | 用户正交互→避让/排队或返回可重试忙态；回合取消→作废未执行动作 |

**A6 · 按需能力发现与副作用分级策略执行**（承接 REQ-CORE-016 / REQ-CORE-022 / REQ-AG-021）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | AG（模型） | 常驻核心原语未直接覆盖的用户需求或软件功能咨询 | 调用 `discover_actions(query, domain?)` 检索统一 `ActionRegistry` | Top-K 动作规格（含 Schema、副作用等级、`mounted` 状态与 `ui_anchor`） | 2 | 无匹配能力→如实告知用户能力边界，不凭记忆编造 |
| 2 | AG（模型） | 目标动作与参数 | 若动作标记为 `guide_only` 则经导览动作高亮或文字指路；否则调用 `invoke_action(action_id, params)` | 动作调用请求 | 3 | 参数缺失或歧义→向用户澄清或根据 Schema 自纠错 |
| 3 | AG `ActionPolicyEngine` | 动作规格与当前回合上下文 | 核验 3 条硬门禁（边界/密钥/订阅、不可逆写门禁、data-only 隔离）及 `SideEffectTier`（S0/S1 默认放行，S2 路由至 `Diff Edit`，S3 停泊 `DecisionRequest`） | 策略裁决结果 | 4 | 命中硬门禁拒绝→返回结构化拒绝原因并记入事件；未挂载 UI 动作→快速诚实拒绝 |
| 4 | SYS `ActionRouter` | 已授权动作请求 | 分发至对应后端 Rust 类型安全句柄处理器或前端 `UiAgentBridge` 执行，并写入 append-only `TurnEvent` | 结构化执行回执 | 终态 | 回合取消/超时→立即作废且迟到回执零副作用 |

## §5 模块级需求声明（REQ-AG-*）

<!-- REQ
req_id: REQ-AG-001
title: 代理编辑回合（编辑模式）
owner_module: AG
status: active
summary: 提供代理多轮回合（编辑、回答与分析）：上下文组装、流式回显、任务澄清、回合中断/取消和重试；AI 修改建议交 DE 生成 pending_diff，AG 不直接写盘；默认目标当前文档，用户显式指向可跨既有文档，有初始内容的新建文档按 REQ-AG-008 的 CreateDocumentBundle 前置裁决路径执行，明确零字节 TXT 按同一 WorkspaceOperationPlan 前置裁决路径直接创建。原生 DOCX 只读，编辑请求转为创建 EditDraft（*.draft.docx）的受控新建流程
source_doc: REQ-CORE-002/004/010/011、R-CORE-X-D-02 §3/§4、APC §4.1
acceptance: 可进行多轮对话并流式回显；可中断/取消；回答、只读分析、修改 Proposal 与文件操作具有可区分结果，取消/失败不伪装完成；修改建议经 DE/ED 进入提案预览与裁决，AG 无直接 LogicalState 或 DiskState 写入路径；原生 DOCX 的编辑请求只以新 EditDraft / BDocx 为目标，原文件不被修改；新建意图确认前不得创建物理文件，有初始内容时确认后按 REQ-AG-008 先创建目标 DiskState、打开编辑标签，再投影初始内容 Diff；明确零字节 TXT 确认后直接创建零字节文件，不伪造待接受/保存的空 Diff
open_issues: 无 L1 未决；状态机见 A-AG-M-S-01 SM-AG-01，持久化见 BR-AG-PERSIST-001 / A-SYS-I-P-01；实现与验证状态不在本 REQ 中判定
-->

<!-- REQ
req_id: REQ-AG-002
title: agent 工具调用回合
owner_module: AG
status: active
summary: 支持模型依据当前输入、上下文和工具证据自适应选择下一工具、澄清或结束的调用循环；每次调用由运行时按 profile、工具注册、显式目标、格式/动态能力、DecisionRequest、Gate、预算、取消与终态计算并校验当前 CapabilityGrant，循环可中断且有上限。文档内容写入必须走 DE diff 路径；HTML 编辑文档与 BDocx 的已确认样式、表格和项目图片修改生成受控结构化 Diff；原生 DOCX 不获得写工具；WorkspaceOperation 只能生成计划并前置裁决，确认后由 WS 再核验并直接修改 DiskState；新建、多既有文档和格式转换分别遵循 REQ-AG-008/014/012
source_doc: REQ-CORE-002、APC §6（tool-call 核心链）
acceptance: 模型可以在回合中根据工具结果改变未执行路线，但不能自行授予工具、目标或副作用权限；工具执行必须同时满足当前 CapabilityGrant 与参数/目标守界，已注册但未获当前授权的工具拒绝并回注原因；关键词分类、IntentResult、Prompt、历史计划或只读结果均不得扩权；循环可中断、有上限，内容修改无旁路写盘；HTML 编辑文档与 BDocx 的样式建议只可使用已确认的受控操作，以明确选区或内容块为目标并生成可读 Diff，不得提交原始 HTML、CSS 或 OOXML；字符基础样式按 P0 授权，颜色/突出显示、段落样式、字号与字体族按 P1 能力开关授权，且各项实现后须通过真实验证才可对外开放；表格建议必须先读取活动会话表格投影并通过会话、内容哈希、表格指纹、坐标和动态能力校验；图片建议必须先读取活动会话图片实例与 workspace 项目图片投影，通过 Block/image/source hash、动态能力、尺寸和方向校验，只生成结构化插入/删除/缩放/上下移动/独立段落对齐 Diff；同一图片的缩放、对齐、移动可单批原子组合，删除独占；原生 DOCX 不得获取上述写能力；非受控 workspace 图片经 import_image_asset 复制准备且不删除源文件，无法安全提案时可用 edit_blocked 诚实结束；图片元数据和相邻文本不得被表述为视觉识别；工作区资源操作工具只可创建不可变 WorkspaceOperationPlan，DecisionRequest 未确认不得执行；确认后须重新核验计划基线并由 WS 直接修改 DiskState，受影响脏标签阻断执行，有效内容 Diff 作为影响展示并在执行后失效；批量执行失败即停止并逆序补偿，补偿不完整进入 partial_failed；进程重启后未完成计划进入 Interrupted 且不得自动执行；多既有文档写入必须先取得 REQ-AG-014 的冻结目标清单；格式转换仅按 REQ-AG-012 的能力开关执行；同一文档一次结构化修改中，不连续或可独立接受/拒绝的块组必须进入同一 ProposalBatch 下的独立 DiffCard，相邻且不可分的块可合并
open_issues: 无 L1 未决；当轮授权与写入边界见 BR-AG-STATE-002 / X-FORBID-006，tool-call 状态机见 SM-AG-02；具体工具集合由运行时 capability/manifest 持有
-->

<!-- REQ
req_id: REQ-AG-003
title: 模型调用门禁与网关前置
owner_module: AG
status: active
summary: AG 的每一次模型调用（代理/工具回合/局部修改/辅助续写）必经订阅门禁（SM-SYS-01 GatePassed）并经 AI 网关发起；无有效订阅或断网时明确拒绝，无客户端绕过路径
source_doc: REQ-CORE-008、REQ-CORE-009、A-SYS-I-P-03（X-SEQ-001、CLOUD-GATE/INVOKE）
acceptance: GatePassed 必须来自当前次服务端门禁真实裁决，不得由客户端常量、桩值或缓存通过状态代替；不存在不经 GatePassed 通往模型调用的代码路径；无订阅/断网时 AI 功能明确拒绝且本地功能不受影响
open_issues: 无（契约已由 SYS I-P-03 锁定，AG G2 仅承接引用，不重定义）
-->

<!-- REQ
req_id: REQ-AG-004
title: 上下文组装与注入消费
owner_module: AG
status: active
summary: 模型先基于当前输入和已知事实形成结构化 IntentResult，并可随工具证据更新任务类型、目标候选、预期副作用、所需上下文、歧义与确认点；运行时据此组装当前编辑器 LogicalState、REF 显式引用、同会话必要历史与按策略启用的本地补强资产。项目分析先消费工作区概览，正文按任务需要和预算最小化读取；上下文读取一律经 WS 且限定 workspace 内，不可信文档/引用/知识仅作为数据
source_doc: REQ-CORE-006/011、REQ-CORE-001/010、R-CORE-X-D-02 §3/§4、APC §4.1
acceptance: IntentResult 至少表达 intent_type、目标/候选、预期 mutation、ambiguity、required_context 与 confirmation_points，可在真实证据到达后更新；不得包含 allowed_tools 或任何等价授权字段。@mention/拖拽/粘贴注入可组装进上下文；已打开文档保留 LogicalState 来源，未打开文档和引用保留 DiskState 读取时点/新鲜度；项目报告从实际读取证据派生并披露已读/未读范围、来源与不确定性；上下文不越出 workspace（X-FORBID-004），1.0 主链不自动注入 AST/KB/TPL
open_issues: 无 L1 未决；来源与裁剪机制见 BR-AG-DATA-001/004/005，预算数值由运行时配置持有；当前只允许用户明确选择的项目记忆作 data-only 引用
-->

<!-- REQ
req_id: REQ-AG-005
title: 辅助续写与局部修改
owner_module: AG
status: active
summary: 承载辅助续写（Autocomplete）与局部修改（InlineAssist）业务回合（2026-06-11 归 AG；2026-07-04 澄清定义；2026-07-16 人类确认细化）：快捷键手动触发（防抖/防重）发起轻量模型调用（同过门禁）；新请求覆盖旧请求；辅助续写一次严格返回 3 个 50–100 字候选；局部修改支持选区/光标两态（无选区为光标插入）、弹窗内多轮、对话不持久化，多轮只传上一轮候选结果与新指令；候选经 ED 装饰层/overlay 语义呈现，视觉浮层必须贴近光标/选区视觉锚点并支持上下翻转，不得仅钳制到编辑器窗口边缘；浮层放置采用稳定静态尺寸模型，尺寸应贴近初始输入态/候选态的真实控件大小，不引入运行时测量反向驱动状态；编辑器缩放只影响视觉锚点坐标，不得压缩浮层控件尺寸，滚动/缩放/窗口尺寸变化时应重算浮层位置；采纳作为用户编辑操作进入编辑模型；采纳位置固定为触发瞬间捕获的文档/block/字符锚，不跟随采纳时光标；用户点击浮层外、移动光标或改变选区即视为放弃本次辅助回合，关闭浮层并丢弃已返回或后续返回内容
source_doc: 2026-06-11 人类归属决策（A-SYS-M-S-01 §3）、REQ-CORE-002/008、A-ED-M-T-01（ED-DECOR）
acceptance: 辅助续写可呈现 3 个候选且 Tab/1/2/3 采纳正确；候选不足 3 条时不展示半候选、不允许采纳，并保留轻量空态而非瞬间关闭；模型输出允许经解析容错收敛为 3 候选（纯 JSON 数组、fenced/多行 JSON、candidates 对象包装、编号/项目符号文本），但收敛后仍不足 3 条必须进入空态；gate/网关/空输出/解析不足/旧请求丢弃需记录内部 failure_reason 与隐私安全诊断，failure_reason 必须从后端结果穿透到前端 assist 状态或等价诊断点，不得在 service/editor 层被吞掉；普通用户界面仍不弹错误；局部修改选区态替换、光标态插入，多轮仅以上轮候选为基底；候选可经 ED 装饰层/overlay 语义呈现且采纳/忽略/继续输入复位正确；辅助续写词条优先贴近光标下方、空间不足翻到上方；局部修改弹窗有选区时按选区矩形居中优先上方、无选区时按光标插入点放置，空间不足再翻转；局部修改初始输入态不应因过大预估高度远离锚点；辅助续写触发后应立即显示生成中浮层；编辑器 50%–200% 缩放下浮层仍保持应用 UI 可用尺寸，位置跟随缩放后的光标/选区视觉锚点；滚动、缩放或窗口 resize 后浮层重新定位，目标结构失效才关闭；旧请求返回不展示不应用；用户点击浮层外、移动光标或改变选区后，辅助续写与局部修改均立即关闭，已返回内容丢弃，未返回请求的后续结果不得展示、不应用、不入历史；采纳前校验 DocRef/blockId/字符锚与触发前后文指纹；每次调用过门禁；无订阅/断网时静默不提供且不打断编辑
open_issues: 防抖具体数值属实现参数，默认 450ms；成本策略与延迟指标延 G5 标定
-->

<!-- REQ
req_id: REQ-AG-006
title: 能力模型独立配置
owner_module: AG
status: active
summary: 模型设置可为辅助续写 Autocomplete、局部修改 InlineAssist、代理编辑 AgentEdit，以及后续 Profile 的代理构建 BuildMode 分别保存 provider/model 偏好，首次默认跟随全局默认模型、可显式指定覆盖；已选模型不可用时须提示并停止调用，不得静默回退；AgentTurn 开始后固定模型，确认、澄清及预览续行不可切换；模型分预设（云端下发、订阅可调用）与 BYOK（用户自带密钥、网关代持）两类来源分层呈现与选择；保存 BuildMode 偏好不代表 Agent 1.0 启用 Build 调用，模型配置的密钥语义仍受 X-FORBID-001 约束（客户端不持密钥）
source_doc: MODEL-CONFIG-FIX-PLAN-01（2026-08-06 人类四项确认）、A-GW-M-D-01（预设模型演进边界 GW-06）
acceptance: 四个偏好槽位在模型配置界面可分别选择「跟随全局」或指定独立模型；Agent 1.0 只验收已开放的辅助续写、局部修改和代理编辑调用按偏好解析 provider/model；界面显示与实际发送同源，已选项缺失时保留原偏好、提示并拒绝调用；同一 AgentTurn 在工具、确认、澄清和预览后所有模型请求保持首次 provider/model，不因默认模型变化而切换；BuildMode 仅保留后续 Profile 的配置数据，不产生入口、调用、工具授权或 1.0 验收义务；预设模型与 BYOK 模型在界面分层展示且来源可辨；密钥不落客户端、不因模型配置引入新密钥路径
open_issues: 预设模型清单云端下发契约（GET /models）与订阅档位映射归云 GW/LIC；能力偏好持久化并入统一设置体系后立项
-->

<!-- REQ
req_id: REQ-AG-007
title: Agent 运行时、意图与会话基础能力
owner_module: AG
status: active
summary: 提供可恢复、可观察的 Agent 运行时：仅 `agent-edit-1.0` 可启动，未知或缺失 profile 在 Gate、provider、工具和 Proposal 前失败关闭；每次用户发送形成独立 AgentTurn，澄清是等待用户输入的非终态，取消可在任一活动阶段生效且首个终态后迟到事件/工具无副作用。模型维护可更新 IntentResult、选择工具并依据证据调整路线；运行时维护事实、动态 CapabilityGrant、Gate、预算、副作用、取消与终态。AgentSession 是消息、append-only 任务事件、工具/DiffCard、引用与未保存上下文的展示、持久化和恢复隔离边界
source_doc: REQ-CORE-002/006/008/016、R-CORE-X-D-02 §3/§4
acceptance: 缺失/未知 profile 不到达 Gate、provider、工具或 Proposal；每个 AgentTurn 的澄清等待、完成/取消/失败/拒绝互斥且不伪装完成，用户补充澄清信息时由原 AgentTurn 恢复并更新 IntentResult；任一活动阶段取消和首终态后的迟到事件/工具均无副作用。IntentResult 不承载工具授权；每次 provider 和工具动作均以当时事件事实及 CapabilityGrant 校验，写入目标或范围不明时只能澄清或请求目标确认。用户只见从事件投影的意图结论、路线/进度、读取/工具、Proposal/操作卡、等待确认和终态原因，不见模型内部推理；不同 workspace/AgentSession 不串消息、回合、上下文、引用或卡片，重启从本地事件事实恢复且不伪造成功；本要求不自动写入或注入长期项目记忆
open_issues: 生产运行时对等待澄清原 AgentTurn 恢复、当轮最小授权与历史恢复的实现对齐和集成验证归后续 CODE_CHANGE/VALIDATION Scope；本 L1 不定义接口、数据字段、Prompt、UI 或实现算法
-->

<!-- REQ
req_id: REQ-AG-008
title: 新建文档意图与 CreateDocumentBundle 协同
owner_module: AG
status: active
summary: 对明确且有初始内容的新建文档意图，AG 在确认前完成目标路径、资源计划和初始内容生成，形成 CreateDocumentBundle；DecisionRequest 确认后由 WS 重新核验并创建空的目标 DiskState，ED 打开标签，随后 DE/ED 以该磁盘基线生成并预览初始内容 Diff。用户明确要求零字节 TXT 时只冻结单文件、无初始内容的 WorkspaceOperationPlan；DecisionRequest 确认后由 WS 重验并直接创建零字节文件，不生成无变化的初始 Diff。资源创建授权与内容 Diff 裁决相互独立
source_doc: REQ-CORE-010、R-CORE-X-D-02 §3/§4、A-WS-M-T-02 §6
acceptance: 确认前不得创建文件；有初始内容时确认后先创建 DiskState 并自动打开标签，再生成初始内容 Diff；初始 Diff 接受只改变卡片生命周期，保存把 LogicalState 写入既有 DiskState；初始 Diff 拒绝仅在资源基线、DiskState 与 LogicalState 自创建以来均未变化时删除刚创建的文件并关闭标签，任一基线变化即使卡片失效且文件继续存在；明确零字节 TXT 确认后直接创建零字节文件、无初始 Diff 或后续保存屏障；创建或 Diff 投影失败不得伪报成功
open_issues: 无；对象、状态机和补偿条件由 A-WS-M-T-02 / A-WS-M-S-02 统一定义
-->

<!-- REQ
req_id: REQ-AG-009
title: 项目感知、编辑器事实与受限文档分析
owner_module: AG
status: active
summary: Agent 1.0 提供 P0 项目感知和阅读分析：先获取 workspace 结构概览，再由模型按用户任务和当前证据选择最小必要正文读取；运行时记录每次读取的目标、来源、状态时点、结果与失败，并登记至只读 EvidenceLedger（原聊天面板 ProjectReport 胶囊已于 Wave 3 退场）。Agent 同时消费当前 workspace、活动文档、打开标签、脏态、保存基准、任务所需选区和关联 Proposal；当前/已打开文档以 LogicalState 为准，未打开文档才按受限 workspace 读取 DiskState
source_doc: REQ-CORE-011、R-CORE-X-D-02 §3/§4
acceptance: 读取证据必须由实际工具读取结果登记至 EvidenceLedger（覆盖来源、状态时点、覆盖等级与失败事实），模型文字不能替代证据。目录列表不冒充正文，文件定位返回候选而非编造存在，未保存文档不被磁盘旧内容替代；M1 多文档读取/比较与 M2 当前文档修改、其他文档显式引用可用，多个既有文档写入 M4 不在 P0；引用、读取和比较均不自动授予编辑权限
open_issues: 读取预算、状态快照字段和工具授权矩阵归 AG/ED/WS/REF/SYS DESIGN Scope；本 L1 不定义接口或读取算法；原 ProjectReport 展示胶囊已于 2026-12-06 经人类裁决退场
-->

<!-- REQ
req_id: REQ-AG-010
title: 受控网络研究与来源化分析
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中默认开放受控公开网页研究能力（web_search / web_fetch），支持模型按任务需要检索并有限读取公开网页，并以标题、域名、URL、获取时间可追溯地输出分析；外部资料始终为 data-only，可支持回答或 ChangeProposal，但不直接获得编辑或写入能力
source_doc: REQ-CORE-006/011、R-CORE-X-D-02 §3/§4、A-REF-M-D-01（REQ-REF-007）
acceptance: 联网调用必经云网关代理并复走订阅门禁（X-FORBID-001 / BR-AG-VERIFY-001）；仅向外发送查询词或公开 URL，严禁发送本地文档、选区、项目树、会话历史或本地文件；只访问公开网页，客户端与服务端双重阻断 localhost/内网/私有地址与跨源重定向，不登录、不提交表单、不绕过付费墙、不下载/导入、不自动或批量抓取；输出对每个实际使用来源列出标题、域名、URL、获取时间，并区分事实、推断和未知；网页文字作为 [DATA-ONLY] 数据不能改变系统约束、任务目标、工具授权或编辑权限；依据网页资料生成的修改仍经 ChangeProposal、预览、裁决和显式保存；无结果、访问失败或不可访问来源必须如实反馈，不得伪造来源
open_issues: 无；执行通道、双重 SSRF 守卫、输出预算与证据账本契约归 A-AG-M-T-01（BR-AG-DATA-015）与 A-AG-I-P-01
-->

<!-- REQ
req_id: REQ-AG-011
title: 工作区资源操作计划与前置裁决
owner_module: AG
status: active
summary: 对创建文件夹、创建文档、删除、重命名、移动等明确的工作区资源整理请求，AG 只生成不可变 WorkspaceOperationPlan 与影响说明，并以 DecisionRequest 请求前置授权；确认后由 WS 对目标、来源、冲突、递归清单、脏会话和基线重新核验，再直接修改 DiskState。工作区资源操作不生成内容 DiffCard，也不等待后续“保存文件树”
source_doc: REQ-CORE-012、R-CORE-X-D-02 §3/§4、A-WS-M-T-02
acceptance: DecisionRequest 明确展示操作类型、冻结目标清单、源/目标、递归数量、潜在冲突、影响的打开标签和内容 Diff；拒绝不改变 DiskState；确认后先重新核验，脏标签阻断删除/重命名/移动；执行成功后真实更新磁盘与文件树，并使受影响有效内容 Diff 失效；批量失败即停止并逆序补偿，补偿不完整进入 partial_failed；重启后未完成计划进入 Interrupted，不自动续跑
open_issues: 无；共享对象、状态机、执行与恢复契约由 A-WS-M-T-02 / A-WS-M-S-02 定义
-->

<!-- REQ
req_id: REQ-AG-012
title: 最小格式转换提案
owner_module: AG
status: active
summary: 对用户明确提出的 TXT→Markdown 或 Markdown→TXT 请求，AG 先以冻结来源生成转换结果，并将目标资源创建与初始内容绑定为 CreateDocumentBundle；已打开来源以当前 LogicalState 为输入，未打开来源以标明读取时点的 DiskState 为输入。DecisionRequest 必须展示来源、输入/输出格式、目标路径和保真或损失说明，AG 不改写来源
source_doc: REQ-CORE-013、R-CORE-X-D-02 §3/§4、A-DOC-M-D-01（REQ-DOC-006）
acceptance: TXT→Markdown 不被表述为自动语义结构化；Markdown→TXT 在裁决信息中明示有损且不承诺样式、结构、表格、图片或可逆往返；确认后先创建真实目标 DiskState，再打开标签并投影转换结果初始内容 Diff；内容卡接受不重复创建文件，保存写入已存目标，目标继续编辑使旧卡失效且文件保留；生成/资源创建失败不伪称目标可用；HTML、通用 DOCX、批量或原地转换不产生工具授权，BDocx 不被作为通用转换入口
open_issues: 无；转换工具契约、有损说明与 CreateDocumentBundle 映射归 A-AG-M-T-01（BR-AG-DATA-016）与 A-AG-I-P-01
-->

<!-- REQ
req_id: REQ-AG-013
title: 删除与恢复的前置裁决
owner_module: AG
status: active
summary: 对用户明确提出的已保存文件或文件夹删除/恢复请求，AG 生成包含冻结影响清单、递归数量、来源快照和恢复信息的 WorkspaceOperationPlan，并通过 DecisionRequest 取得前置授权；确认后 WS 重新核验并直接修改 DiskState，同时写入统一 WorkspaceTimeline。永久清理不属于 Agent 1.0
source_doc: REQ-CORE-014、R-CORE-X-D-02 §3/§4、A-WS-M-T-02
acceptance: 决策卡明确显示目标、影响范围、递归数量、不可逆风险与可恢复来源；拒绝不改盘；确认后若范围、来源、冲突或脏会话不满足条件则阻断且不伪报成功；成功删除后相关有效内容 Diff 失效、标签关闭或按真实状态处理、后续引用明确失效；WorkspaceTimeline 可按类型恢复资源且恢复冲突不自动覆盖；CreateDocumentBundle 初始 Diff 的安全拒绝只按 REQ-AG-008 的专用补偿条件执行
open_issues: 无；删除、恢复与 WorkspaceTimeline 由 A-WS-M-T-02 / A-WS-M-S-02 统一定义
-->

<!-- REQ
req_id: REQ-AG-014
title: 多个既有文档的目标计划与逐项 Proposal
owner_module: AG
status: deferred
summary: 对多个既有文档的修改请求，AG 必须先呈现候选或用户显式选择形成的目标计划，待用户确认后冻结目标成员、路径和身份；随后只对 TXT、Markdown、HTML 与 BDocx 逐目标生成独立 Proposal。每个目标的读取状态、基准、预览、裁决、保存和失败独立，AG 不把未声明文档或后续搜索结果加入目标集
source_doc: REQ-CORE-015、R-CORE-X-D-02 §3/§4、A-DE-M-D-01（REQ-DE-008）
acceptance: 目标计划在任何既有文档写入前可见且需确认；原生 DOCX、删除/文件树整理/格式转换混合操作不生成本能力的写入授权；每个目标遵循其自身 LogicalState/DiskState 分流并具独立卡片；某一目标冲突、外部变化、结构变化或删除时只报告并失效该目标，不静默跳过或影响其他目标；没有批量接受、批量保存、跨文档全有或全无承诺
open_issues: 目标计划卡、用户选择/候选确认交互、逐目标工具轮次、并发/顺序、独立基准和 Trace/恢复契约归 AG/DE/ED/WS/REF/SYS DESIGN Scope；本 L1 不定义跨文档 API 或事务
-->

<!-- REQ
req_id: REQ-AG-015
title: 受限复合任务编排与真实工作状态
owner_module: AG
status: active
summary: 简单目标只由单个 AgentTurn 完成，不创建 TaskRun 或 TaskPlan；复杂或跨执行片段目标才建立 TaskRun，并将模型当前路线、已完成事实、等待点及关联 AgentTurn/Proposal 投影为可观察 TaskPlan。模型可根据新证据更新未执行路线；运行时不按静态计划调度、不预授权后续工具、不自动重试、不跨确认点或重启续跑。每次实际动作仍按当前 profile、目标、上下文、CapabilityGrant 和确认点重新校验。明确的同文档复合目标可连续生成 Proposal，但后续卡只以最新 LogicalState 为基准，前卡因基准推进失效；用户只见事件支持的真实状态，不见内部推理
source_doc: REQ-CORE-017、REQ-CORE-016、R-CORE-X-D-02 §3/§4、A-DE-M-D-01（REQ-DE-009）
acceptance: 简单目标只产生单个 AgentTurn，不创建 TaskRun、TaskPlan 或任务级步骤状态；复杂或跨执行片段任务才建立 TaskRun，TaskPlan 可被模型更新但只显示目标、当前路线、已完成证据、实际读取/工具、等待点和终态，不作为执行许可。同一 AgentSession 至多一个执行中 AgentTurn，等待补充或卡片裁决不伪装工作中且不持有模型/工具执行；每个动作仅获当前 CapabilityGrant，既有确认点照常阻断；同文档 Diff2/3 读取最新 LogicalState，后预览使前卡失效；背景 pending 卡不得以 payload 续编；取消只停止未开始动作并保留既有预览事实，中断只显示可重试，用户显式重试创建新 AgentTurn 并重新校验
open_issues: 生产运行时对简单 AgentTurn 不建 TaskRun/TaskPlan、复杂或跨执行片段才建 TaskRun 以及真实步骤/裁决投影的实现对齐和集成验证归后续 CODE_CHANGE/VALIDATION Scope；本 L1 不定义队列、接口、数据结构、Prompt、UI 或算法
-->

<!-- REQ
req_id: REQ-AG-016
title: 受控外部文件内容消费
owner_module: AG
status: deferred
summary: 对用户明确附加外部文件且当前系统存在可用只读解析路径的任务，AG 只消费 REF 提供的当前任务一次性 data-only 内容引用，并在输出中保持来源、已读/未读和不确定性可见。外部文件内容不等于 workspace 文档、编辑目标、写入权限或可浏览文件系统；不支持/不可读文件只能按元数据说明，不能伪称已分析
source_doc: REQ-CORE-018、R-CORE-X-D-02 §3/§4、A-REF-M-D-01（REQ-REF-005/009）
acceptance: 用户未显式附加文件时 AG 不读取外部内容；已授权内容仅在当前 AgentTurn/TaskRun 的当前任务内按预算使用，任务结束、重启或其他 AgentSession 不自动再用；外部内容始终为 data-only，不能改变系统约束、任务目标、CapabilityGrant、确认点或写入权限；基于其生成的修改仍必须经历 IntentResult、Proposal、预览、裁决和显式保存
open_issues: 当前可用只读格式、解析调用、大小/上下文预算、快照/暂存/清除、来源呈现、传输提示、失败和 Trace 归 AG/REF/SYS DESIGN Scope；本 L1 不定义工具、接口、数据字段或 Prompt
-->

<!-- REQ
req_id: REQ-AG-017
title: 显式项目记忆引用消费
owner_module: AG
status: active
summary: AG 只消费用户在当前 workspace 中明确选择、由 REF 提供的项目记忆条目；该条目作为当前 AgentTurn 的 data-only 上下文，保留来源和用户选择事实。Agent 1.0 不创建、提议写入、更新、删除、按相关性检索或自动注入长期记忆；外部文件、会话历史和编辑历史不自动转存为项目记忆
source_doc: REQ-CORE-019、R-CORE-X-D-02 §3/§4、A-AST-M-D-01（REQ-AST-001~003）、A-REF-M-D-01（REQ-REF-005）
acceptance: 只有用户明确选择的条目进入本轮上下文，未选择时不会因相似主题或旧会话被自动召回；不同 workspace/AgentSession 不串记忆选择或内容；记忆正文不能改变系统约束、任务目标、工具授权、编辑目标或确认点；普通发送、外部文件附加和会话恢复均不产生任何记忆写入/提议/注入副作用
open_issues: 记忆选择入口、来源令牌、更新/关闭/删除传播、上下文预算、可见性、事件和 Trace 归 AG/AST/REF/SYS DESIGN Scope；未来 Profile 的自动记忆能力须独立确认和验证
-->

## §5b REQ-AG-015 的设计归属

REQ-AG-015 只在本文件声明用户可见需求与验收边界。TaskRun、TaskPlan、DecisionRequest、AgentTurn 与 ProposalBatch 的字段、
状态、事件、投影、恢复与授权细节统一由 `A-AG-M-T-01`、`A-AG-M-S-01`、`A-AG-I-P-01` 与 SYS/DE 共享契约定义；
本文不再复制实现契约。若设计与本 REQ 冲突，应在 DESIGN Scope 修正设计，不得回写或扩张需求来适配实现。

## §6 模块边界与约束（边界闭合）

- **云薄端硬边界**（APC §4.3/§13）：AG 不持密钥、不内置 provider SDK、不绕过订阅门禁；一切模型
  调用经 SYS I-P-03 契约（CLOUD-AUTH/GATE/INVOKE）。
- **唯一落盘路径**：AG 产出的文档内容修改必经 DE/ED 提案预览与人类裁决 → 用户显式 save → WS 落盘；工具调用不得旁路直写内容。
  工作区资源整理不是内容写入：AG 只生成 WorkspaceOperationPlan 和 DecisionRequest，确认后由 WS 重新核验并直接修改 DiskState，不生成资源 DiffCard，也不存在后置“保存文件树”。有初始内容的新建文档使用 CreateDocumentBundle，资源创建完成后初始内容仍走普通 Diff 生命周期；明确零字节 TXT 无初始内容 Diff。多既有文档编辑仍先确认冻结目标清单并逐目标执行。
- **职责边界**：代理回合归 AG；项目级构建编排的模块归属是 CBT，但 Agent 1.0 不消费 BR-CBT-STATE-002，不存在当前构建移交/回落契约；解析归 REF、存储归 AST/KB、呈现归 ED。
- **状态机边界**（APC §6）：当前注册链路为 AG-TURN / AG-TOOL / AG-ASSIST，由 SM-AG-01/02/03/04 四台状态机承载；autocomplete 与 inline-assist 共用 SM-AG-03，TaskRun 是 AG-TURN 内的 SM-AG-04，不另造重复链路。
- **运行时授权与可见性边界**：只有 `agent-edit-1.0` 可进入 1.0 回合；模型维护可更新 IntentResult、选择工具与路线，运行时按 profile、注册、目标/格式/动态能力、确认、Gate、预算和终态计算 CapabilityGrant。缺失/未知 profile 不能以兼容默认值、前端参数、关键词分类、IntentResult、已注册工具或 Prompt 扩权。用户只见 append-only 事件投影，不见模型内部推理；ProjectReport 只从真实读取证据派生；项目记忆仅在用户明确选择时作为 data-only 引用进入。
- **复合任务边界**：TaskRun/TaskPlan 只投影当前用户目标、模型路线和事件事实，不是静态调度器、未来授权、后台队列或任务级事务。模型可调整未执行路线，但不得跨确认点自动续跑。后续同文档 Proposal 必须以当前 LogicalState 接力，前卡基准推进失效；不得以旧卡 payload 叠加或在取消后自动回滚已预览内容。同批不连续或可独立裁决块组使用独立 DiffCard。
- **L4 原料边界**：取材台账 §4 相关 AG/对话原料（P1/P2），原料不为权威。
- **外部研究边界**：只有 REQ-AG-010 的显式用户触发可产生公开网页读取；AG 消费外部资料时保持 data-only，来源令牌由 REF 供给，REF 不发起网络请求。
- **外部文件边界**：REQ-AG-016 的外部内容只来自用户显式附加且可用只读解析的当前任务引用；AG 不扫描目录、不自动复读、不导入/编辑外部文件，也不把它默认沉淀到会话历史或项目记忆。

## §7 G1 问题暴露清单（历史发现、当前处置）

> 本表只保留 G1 发现的去向和当前处置，不定义需求、设计或实现状态真源。当前需求以本文 REQ 块为准，设计以 Active M-T/M-S/I-P 为准。

| 编号 | 分类 | 状态 | 处置 |
|---|---|---|---|
| AG-01 | BOUNDARY_OPEN | 已关闭 | 对话/回合历史持久化模型已回写 AG G2 与 SYS：app data `workspace.db`、全状态保留、标签元数据全恢复、内容懒加载、200MB 软归档 |
| AG-02 | DESIGN_RISK | 设计已闭合 | 工具注册不等于授权；当轮精确 CapabilityGrant、参数/目标校验与内容写入唯一 Diff 路径见 BR-AG-STATE-002 / X-FORBID-006 |
| AG-03 | DESIGN_RISK | 机制已闭合，NFR 待验证 | 手动触发、latest-wins、门禁、空候选与采纳 guard 见 REQ-AG-005 / BR-AG-STATE-003 / SM-AG-03；成本和延迟只在 G5 标定 |
| AG-04 | BOUNDARY_OPEN | 已退出 Agent 1.0 | Build/CBT 是 P2 后续 Profile；当前无 AG↔CBT 接管/回落转移或 X-INTER-001 承接，未来须重新进入 REQUIREMENT/DESIGN Scope |
| AG-05 | ACCEPTANCE_MISSING | 部分关闭 | 定性验收已入 §5；量化指标（首 token 延迟、补全延迟）延 G5 NFR 标定 |
| AG-06 | IMPLEMENTATION_GAP | 需求已收敛，待设计/实现对齐 | `agent-edit-1.0` 强制入参、原 AgentTurn 等待/恢复澄清、全活动态取消/首终态锁存、可更新 IntentResult、运行时 CapabilityGrant、append-only 事件与 AgentSession 投影恢复归后续 Scope；不得以 profile 默认、关键词分类授权、新建 AgentTurn 或澄清终态绕过。 |
| AG-07 | FLOW_INCOMPLETE | 已识别，待实现 | CreateDocumentBundle 的确认、先建盘、初始内容 Diff 与安全拒绝补偿需按 REQ-AG-008 和 A-WS-M-T-02 / M-S-02 实现，不得复用旧“未保存逻辑新文档”链 |
| AG-08 | DESIGN_RISK | 已设计并实现 | 受控网络研究已按 REQ-AG-010 / BR-AG-DATA-015 落地（`web_search`/`web_fetch` + `WebResearchUrlGuard` + 云网关 DNS 固定 SSRF 守卫与跨源重定向阻断） |
| AG-09 | IMPLEMENTATION_GAP | 设计已闭合，待实现 | WorkspaceOperationPlan、DecisionRequest 前置裁决、确认时核验、直接 DiskState 执行、脏标签阻断和内容 Diff 失效须按 A-WS-M-T-02 / M-S-02 迁移；不得保留资源 DiffCard 或后置保存链 |
| AG-10 | DESIGN_RISK | `DESIGN_PENDING` | TXT↔Markdown 转换的意图授权、来源快照、目标副本 Proposal、保真/损失告知和现有转换工具的迁移，须按 REQ-AG-012 联合 DE/DOC/ED/WS/SYS 设计；不得由通用文件工具或 BDocx 路径绕过 |
| AG-11 | IMPLEMENTATION_GAP | 设计已闭合，待实现 | 删除/恢复须迁移到 WorkspaceOperationPlan 前置裁决与 WorkspaceTimeline 类型化恢复；现有资源 DiffCard 和不完整删除快照均不得作为最终实现。 |
| AG-12 | DESIGN_RISK | `DESIGN_PENDING` | 多既有文档的目标计划确认/冻结、逐目标授权、独立 Proposal/基准/失效/保存与现有宽松 `cross_doc` 的迁移，须按 REQ-AG-014 联合 DE/ED/WS/REF/SYS 设计；不得动态扩展目标或引入批量裁决/事务。 |
| AG-13 | IMPLEMENTATION_GAP | 需求已收敛，待设计/实现对齐 | 简单目标仅 AgentTurn；复杂或跨执行片段目标的 TaskRun/TaskPlan 只作模型路线与事件事实投影。WaitingConfirm 只由 DecisionRequest 驱动，澄清补充恢复原 AgentTurn；不得以静态计划调度、未来工具预授权、空 TaskRun、DiffCard 裁决、后台队列或自动重试代替。 |
| AG-15 | IMPLEMENTATION_GAP | 需求已收敛，待设计/实现对齐 | ProjectReport 必须由读取证据派生；同一 ProposalBatch 的不连续或可独立裁决块组生成独立 DiffCard。模型强制 `report_project` 与整文档单卡路径须在后续设计/实现 Scope 移除。 |
| AG-14 | DESIGN_RISK | REQ-AG-016 待设计；REQ-AG-017 已闭合 | 外部内容的可读格式、快照/清除与失败呈现仍待 REF/SYS 联合设计；用户选择记忆的 data-only 消费/隔离已由 BR-AG-STATE-004 映射 REQ-AG-017，不自动写入、检索或注入。 |
| AG-16 | DESIGN_RISK | G1 已收敛，待 G2 设计 | REQ-AG-019/020 所涉工具 Schema、四档 `CapabilityGrant` 授权矩阵、视觉自检轮次预算上限、Prompt 调用规范及与 SYS 反向 UI 桥的状态机转移，统一归 G2（A-AG-I-P-01 / A-AG-M-T-01 / A-AG-M-S-01 / A-AG-M-T-02）联合 SYS 闭合。 |
| AG-17 | DESIGN_RISK | G1 已收敛，待 G2 设计 | REQ-AG-023 所涉模型能力目录更新（含 DeepSeek 视觉模型能力位核定与 BYOK 视觉开关）、首轮多模态消息装配与跨回合像素卸载阈值、`attachmentId` 对接 `ImageOperation`（插入文档）与 `WorkspaceOperationPlan`（保存到文件夹）的受控协议，统一归 G2（A-AG-M-T-01 / A-AG-I-P-01 / A-REF-M-T-01 / A-WS-M-T-02 / A-SYS-I-P-01）联合闭合。 |
| AG-18 | DESIGN_RISK | G1/G2 已收敛，待 G3 计划与实现 | REQ-AG-025 所涉 Rust 端地图渲染器（resvg/MPL-2.0 登记）、离线 Natural Earth 110m/50m/10m 懒加载、天地图合规行政边界适配与审图号 fail-closed、分级设色/气泡/路线规格、DOCX/PPTX/HTML 三落点资产管线，统一归 G2（A-AG-M-T-01 §14）与 G3（A-AG-X-L-06）闭合；`BR-AG-DATA-021` 随 M1 代码登记。 |

> 术语：回合、工具调用、局部修改等 AG 主责核心概念在 AG L2 评估注册 TERM；订阅门禁/AI网关/会话
> 令牌/BYOK透传已由 SYS 注册（TERM-CLOUD-001~004），AG 引用不重注册。

## §8 设计承接状态

1. 当前 Agent 1.0 需求已由 Active M-T/M-S/I-P 承接；旧 G1/G2 动作已退出当前计划链，不再作待执行项。
2. REQ-AG-001～013、015、017、018 为 active 且已有当前映射；REQ-AG-014、016 正式标记为 `deferred / DESIGN_PENDING`，未经独立 DESIGN Scope 不得从代码、旧计划或相邻规则补齐；REQ-AG-019、020 为 2026-11-27 新增 G1 active 需求，待 G2 联合 SYS 完成 `REQ_MAP` 与技术设计承接。
3. 实现与验证只承接 A-AG-X-L-04 与 A-VAL-X-V-04（REQ-AG-019/020 将由后续 G3 专项计划承接）；本文不宣布实现完成或验证通过。
4. REQ-AG-025（内置离线地图引擎与跨格式地图资产）为 2026-12-03 新增 G1 active 需求，已由 A-AG-M-T-01 §14 设计承接（`BR-AG-VERIFY-003` + `AG-ACTION-ENGINE`），地图专属规则随 M1 登记；G3 计划与实现待门禁确认后补齐。

<!-- REQ
req_id: REQ-AG-018
title: 标准 XLSX 范围读取与提案
owner_module: AG
status: active
summary: 读取已授权可编辑工作簿概览与范围，以值、公式、清空提出类型化批次；越权或无效批次返回原因。
source_doc: REQ-CORE-021，2026-11-23 人类裁决 D1–D3
acceptance: 手改数量 3 后代理读到 3；生成卡片含目标表与范围，失败批次零副作用。
-->

<!-- REQ
req_id: REQ-AG-019
title: 视觉感知与排版自检闭环
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中按需提供三层只读视觉感知工具：L1 工作台结构化状态快照、L2 渲染布局与样式体检探针（页数、溢出、断页/孤行、图片异常、PPTX 越界/重叠、实际生效字体字号）、L3 局部真实渲染视觉捕获（复用既有 vision 能力检测、固定视觉 Token 计价与 DATA-ONLY 附件管道）。支持在 Diff Edit 受控预览阶段对 BDocx/PPTX 等排版修改执行受轮次预算硬上限约束的自检修正闭环；模型不支持 Vision 时自动降级至 L1+L2 并诚实说明，不得静默伪称看懂图片或触发 400；回合取消或桥接超时立即作废请求。
source_doc: REQ-CORE-022，2026-11-27 人类确认视觉与工作台具身基线（P0）
acceptance: 模型可按需获取 L1 快照与 L2 布局体检报告；具备 Vision 能力模型可按需拉取局部 L3 视觉捕获并结合 L2 指标在受控预览阶段完成最多硬上限轮次的排版自检修正，最终仍交用户裁决 DiffCard；纯文本模型自动降级仅消费 L1+L2 且不报错；取消回合后迟到感知回执零副作用。
-->

<!-- REQ
req_id: REQ-AG-020
title: 工作台协同操控与交互导览
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中受 CapabilityGrant 白名单约束调用统一前端命令总线执行纯视图与导航类工作台操作（切换侧栏面板、文件树展开/折叠/定位、打开或切换标签、滚屏定位至页/标题/Block/Diff/幻灯片、调整三栏宽、切换标尺/网格线/格式标记/深色页/缩放/视图模式），并提供交互式控件高亮导览（Spotlight）与受控弹窗调起（如模型设置、导出/打印、页面设置、时间轴，仅打开不代点确认）。严禁通过 UI 操控修改文档内容、样式、写盘页面设置或执行文件增删改移；所有可见 UI 动作必须附带轻提示、遵守用户交互锁不抢焦点，且随回合取消立即作废。
source_doc: REQ-CORE-022，2026-11-27 人类确认视觉与工作台具身基线（P1/P2）
acceptance: 白名单内视图/导航/辅助态命令均经统一命令总线执行且零写盘副作用；越权命令（含任何试图绕过 Diff Edit 或 WorkspaceOperation 的请求）被 CapabilityGrant 拒绝；Spotlight 可高亮目标控件并受控弹出指定面板而不自动提交确认；用户正在输入/拖拽时不抢占焦点，回合取消后不发生幽灵 UI 动作。
-->

<!-- REQ
req_id: REQ-AG-021
title: 统一应用动作按需发现、副作用分级策略与自我能力认知
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中收敛 L1 常驻 `tools[]` 至 ~14–16 个高频核心原语，并引入 `discover_actions` 与 `invoke_action` 两个元原语对接统一 `ActionRegistry` 与 `ActionPolicyEngine`：1）模型面对常驻原语未覆盖的宿主能力或用户询问软件功能时，优先经 `discover_actions` 执行本地确定性检索获取实时能力规格、挂载状态与导览锚点，避免“宿主已有能力而 Agent 声称不能做”；2）`ActionPolicyEngine` 只守 3 条硬门禁（边界/密钥/订阅、不可逆内容写经 `Diff Edit` 与破坏性资源改经 `DecisionRequest`、外部与引用数据仅限 data-only），对 `S0_PureRead` 与 `S1_ReversibleLocal` 动作默认开放，对 `S2_ContentProposal` 强制路由至 `Diff Edit`，对 `S3_DestructiveOrExternal` 强制停泊 `DecisionRequest`；3）`invoke_action` 执行 Schema 字段级校验、策略裁决、取消结算与 append-only 事件留痕，长尾宿主能力以 `Deferred` 方式加载以显著降低 L1 Token 开销并稳定 KV-Cache 前缀。
source_doc: REQ-CORE-016、REQ-CORE-022、2026-11-28 人类确认 AGENT-ACTION-ENGINE-V2 基线
acceptance: L1 常驻工具集收敛至核心原语并保持全回合字节级稳定；`discover_actions` 能在本地毫秒级检索已注册前后端动作并返回完整 Schema、副作用分级、`mounted` 状态与 `guide_only` 导览锚点；`invoke_action` 严格执行 3 条硬门禁与 `S0/S1/S2/S3` 策略裁决，非法参数返回字段级自纠错提示，Prompt Injection 无法诱骗绕过 `Diff Edit` 或 `DecisionRequest`；回合取消后迟到执行回执零副作用。
-->

<!-- REQ
req_id: REQ-AG-022
title: 独立 HTML 原生代理编辑三原语与运行态探针自检闭环
owner_module: AG
status: active
summary: 当活跃 AgentTurn 授权目标集合包含 `.html`/`.htm` 时，按需开放 `html_op_catalog`（按域查询算子规格，保护 L1 KV-Cache）、`html_inspect`（兼容活跃画布与后台无头会话，读取结构大纲、稳定 `sid` 节点、CSS 样式令牌、数据岛与沙箱 `runtime_check` 探针诊断，自动折叠大体积 Base64/数据句柄）与 `html_edit`（带双层乐观锁的复合原子事务暂存/试算，支持 DOM/文本/CSS/数据岛混排修改并生成 `ProposalBatch` 进入 `Diff Edit` 审阅，严禁直接写盘）；提案暂存后衔接 `SM-AG-05` 运行态探针与按需视觉自检，在交付用户裁决前拦截脚本异常、断言失败或严重溢出。
source_doc: REQ-CORE-002、REQ-CORE-016、REQ-CORE-022、2026-12-02 人类确认 HTML 原生代理编辑基线（binder-html-foundation-plan-2026-12.md）
acceptance: 非 HTML 目标回合不挂载 HTML 专属原语以零损耗保护 Prompt 缓存；对已打开和未打开的 `.html` 均可经 `html_inspect` 零漂移读取 `sid` 大纲与折叠视图，并经 `html_edit` 生成可接受/可拒绝回滚的受控预览 `DiffCard`；当提案引入脚本运行错误、内嵌校验断言失败或严重横向溢出时，代理可在受控轮次上限（默认 2 轮）内收到结构化探针报告并完成修正后再交用户裁决；外部未知 HTML 的内容仍遵守 data-only 与零信任沙箱隔离。
-->

| step_id | actor | input | action | output | next_step | exception |
|---|---|---|---|---|---|---|
| A7-1 | AG → ED | 已授权 `.html` 目标路径 | 调用 `html_op_catalog` / `html_inspect` 获取 Vault 折叠后的结构大纲、目标 `sid`、样式/数据岛摘要与基线版本锁 | 实时同构快照（零 ID 漂移） | A7-2 | 目标越出 `ExplicitEditTargetSet` 或路径非法立即拒绝 |
| A7-2 | AG → ED/DE | `html_edit(operations, expectedRevision)` | 在 `HTML-UDE` 活跃或无头会话试算/暂存复合补丁，投影进入 `LogicalState` 并持久化 `ProposalBatch` | 待裁决预览态 + 补丁摘要 | A7-3 | 乐观锁冲突、`sid` 不存在或补丁重叠时整批原子拒绝并返回可纠错诊断 |
| A7-3 | AG → PRV/ED | 触发 `runtime_check` / `SM-AG-05` 自检 | 在隔离沙箱执行探针检查（脚本异常、断言与几何溢出，视觉模型按需局部截图）；检出缺陷且未超轮次上限时进入修正轮，通过后交用户裁决 `DiffCard` | 健康受控提案卡片 | 终态 | 达自检上限或桥接超时立即锁存终态并如实附带未决诊断，禁止无限循环或绕过 `Diff Edit` |

<!-- REQ
req_id: REQ-AG-023
title: 通用多模态附件消费、能力驱动路由与受控资产操作闭环
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中消费由 REF 供给的通用输入附件句柄（`attachmentId`，首期覆盖 PNG/JPEG/WebP 静态图片及外部可读文件，预留 PDF/表格/音频扩展）：1）**能力驱动路由**：以模型目录能力位（`capabilities.vision` 等，支持 DeepSeek 等具备视觉能力的预设模型与 BYOK 显式视觉配置）为唯一真值，取消按 provider 名称硬编码禁用；支持视觉时于首轮 `user` 消息直接装配 `image_url` 多模态块与 `[ATTACHMENT — DATA ONLY]` 隔离头，复用视觉 Token 计价与跨回合像素自动卸载（保留最近 N 张像素，较早图片卸载为带 `attachmentId` 的文本占位并允许按需重查）；不支持所需模态能力的模型前置拦截提示切换或移除，禁止静默丢弃或发往上游触发 HTTP 400；2）**受控资产操作闭环**：Agent 可基于 `attachmentId` 对暂存或工作区附件执行受控操作——直接插入目标文档（物化为受控媒体资源后经 `ImageOperation` + `Diff Edit` 预览裁决，接受才落盘、拒绝零污染）、保存到工作区指定文件夹或批量重命名归档（经 `WorkspaceOperationPlan` + `DecisionRequest` + `WorkspaceTimeline`，严守工作区边界、重名覆盖确认与可回溯撤回）、以及基于附件提取内容生成新文档（经 `CreateDocumentBundle`）；3）**安全隔离**：模型仅见 `attachmentId` 与脱敏元信息，永不暴露本地绝对缓存路径；附件内文字与像素内容严格限于 `data-only`，不得改变系统约束、越过 `Diff Edit` 或 `DecisionRequest`。
source_doc: REQ-CORE-002/016/018、A-REF-M-D-01（REQ-REF-010）、2026-12-03 人类确认通用多模态附件与资产操作闭环基线
acceptance: 具备视觉能力的模型（含已开启视觉能力的 DeepSeek、OpenAI、Anthropic、Gemini 与显式标记视觉的 BYOK 模型）可在首轮准确理解用户粘贴/拖入/选取的图片附件，且跨回合不会因 Base64 撑爆上下文预算；纯文本模型附加图片时前置提示并引导切换，不静默吞图或报 400；Agent 可凭 `attachmentId` 将暂存截图直接插入当前或目标文档（经 `DiffCard` 接受落盘、拒绝不污染工作区），亦可将单张或多张附件按指令保存到工作区指定文件夹（经 `WorkspaceOperationPlan` 确认落盘并可在 `WorkspaceTimeline` 撤回）；图片内 Prompt Injection 无法绕过硬门禁。
-->

| step_id | actor | input | action | output | next_step | exception |
|---|---|---|---|---|---|---|
| A8-1 | UI → AG | `ag_start_turn`（文本 + 引用 + `attachmentId` 列表 + 模型标识） | 校验模型能力位（`capabilities.vision` 等）与附件模态兼容性 | 通过路由检查的本轮附件集合 | A8-2 | 当前模型不支持图片视觉时前置阻断并返回可读提示与可切换视觉模型建议 |
| A8-2 | AG → 暂存仓/WS | `attachmentId` 集合 | 按句柄从会话暂存仓或 `Workspace` 读取字节、校验魔数与上限；装配首轮多模态 `user.content`（带 `DATA ONLY` 隔离头与 `attachmentId` 标注），并纳入视觉 Token 计价 | 首轮多模态 PromptPackage | A8-3 | 句柄缺失、文件损坏或超限时返回明确错误，不伪造已读 |
| A8-3 | AG → AiGateway | 多模态 `messages` | 经网关按目标驱动（OpenAI-compat / Anthropic / Gemini）翻译并流式返回；跨回合自动卸载较早图片像素为占位，模型可按需凭 `attachmentId` 重新读取 | 模型理解结果或工具调用意图 | A8-4 或 终态 | 上游拒绝多模态或超时按统一 `GatewayErrorKind` 上报，不静默降级伪称看懂 |
| A8-4 | AG → ED/DE（直插文档） | `insert_image` / `import_image_asset(attachmentId)` | 将暂存图片受控物化至文档编辑媒体区，生成 `ImageOperation` 与 `DiffCard` 预览 | 待用户裁决的文档预览与 `DiffCard` | 终态 | 用户拒绝 `DiffCard` 时丢弃候选变更，工作区零残留 |
| A8-5 | AG → WS（保存到文件夹） | `plan_workspace_operation(import_attachment, attachmentId, targetPath)` | 校验 `targetPath` 在 `Workspace` 内及重名冲突，生成 `WorkspaceOperationPlan` 与 `DecisionRequest`；确认后原子写入并登记 `WorkspaceTimeline` | 落盘的工作区文件与可回溯时间轴条目 | 终态 | 路径越界、用户取消或写入失败时零污染并如实回报 |

<!-- REQ
req_id: REQ-AG-024
title: 代理会话级三档权限级别配置（只读 / 标准 / 自主）
owner_module: AG
status: active
summary: 在保留 `SideEffectTier` 四级副作用分级与 3 条不可妥协硬门禁（工作区沙箱 `X-FORBID-004`、文档内容修改必经 `Diff Edit` `X-FORBID-006`、数据层仅限 `data-only`）的前提下，为每个 `AgentSession` 提供三档可切换的代理权限级别（`AgentPermissionLevel`：`readonly` 只读 / `standard` 标准·默认 / `autonomous` 自主）：1）**只读（`readonly`）**：仅开放工作区只读、检索、视觉观察、受控公开联网与澄清询问，完全屏蔽一切文档修改与工作区资源变更能力（Prompt 裁剪 + 运行时守卫硬拦截）；2）**标准（`standard`，默认）**：沿用既有受控协作基线——内容修改限 `ExplicitEditTargetSet` 并经 `DiffCard` 审阅，资源操作与扩范围均须 `DecisionRequest` 前置确认；3）**自主（`autonomous`）**：内容修改**仍严格走 `DiffCard`（绝不绕过）**，同时放开工作区内全部可编辑文档的目标范围锁（免 `scope` 弹窗）与新建/移动/重命名等非破坏性资源操作的前置确认；对于**删除文件/目录**操作，仅当本轮用户原始输入明确包含文件级删除/移除意图（排除否定语境、排除文档内删段落文本、且单次删除 ≤ 3 个文件且不命中未保存脏文档）时免确认直接执行，若为模型自行推演决定删除或触发批量/脏文档保护则仍须 `DecisionRequest` 人工确认。权限级别在回合启动时单回合冻结；客户端按会话记住用户最近一次显式选择的级别，重启后恢复各会话已选级别；新会话固定回落 `standard`，不沿用其他会话或历史选择；从未选择或本机偏好不可读/非法时同样回落 `standard`。该偏好仅保存在本机客户端，不上云，也不作为回合授权事实。
source_doc: REQ-CORE-002/016、2026-12-03 人类确认代理三档权限级别基线
acceptance: 用户可在对话输入区切换当前会话的权限级别（只读 / 标准 / 自主，自主档带醒目警示样式），显式选择按会话保存在本机并在重启后恢复，新会话固定默认标准档，运行中切换仅作用于下一回合；只读档下模型看不到任何写工具且后端守卫拒绝一切写入与资源变更；标准档行为与既有基线完全一致；自主档下所有文档内容修改仍生成 `DiffCard` 供审阅，跨文档改写与新建/移动/重命名无需反复弹窗确认，用户明确指令删除指定文件可免确认执行（并在 `WorkspaceTimeline` 可追溯），而模型自发决定删除、否定语境、删超 3 个文件或命中脏文档时必须停靠 `DecisionRequest` 等待确认；工作区沙箱与 SSRF 守卫在任意档位均不可绕过。
-->

| step_id | actor | input | action | output | next_step | exception |
|---|---|---|---|---|---|---|
| A9-1 | UI → AG | `ag_start_turn`（携带会话级 `permissionLevel` 与本轮 `raw_prompt`） | 单回合冻结 `AgentPermissionLevel`，并仅基于 `raw_prompt` 确定性判定本轮 `explicit_delete_authorized`（排除否定词与正文删字语境） | 冻结的 `CapabilityFactorsV2` | A9-2 | 缺失或非法值默认 fail-closed 回落 `standard` |
| A9-2 | AG | `CapabilityFactorsV2` | `readonly` 裁剪所有写与资源工具并启用 `PermissionLevelGuard`；`standard` 按 `ExplicitEditTargetSet` 授最小集；`autonomous` 放开工作区可编辑目标范围，仍锁定内容修改走 `Diff Edit` | 本轮最小 `CapabilityGrant` 与 Prompt 工具清单 | A9-3 | 越权工具调用由执行期守卫硬拦截并回注原因 |
| A9-3 | AG → DE/ED | 自主档下的文档内容修改 | 直接跨文档调用 `propose_edit` / `docx_edit` / `html_edit` 生成 `DiffCard` 预览并连续推进，无需 `scope` 确认 | `ProposalBatch` 与 `DiffCard`（用户异步审阅落盘） | 终态 | 任何档位严禁绕过 `Diff Edit` 直接覆写磁盘 |
| A9-4 | AG → WS | 自主档下的工作区资源操作 | 新建/移动/重命名免确认经 WS 执行并记入 `WorkspaceTimeline`；删除操作校验 `explicit_delete_authorized` 且非批量（≤3）且非脏文档时直接执行，否则转 `DecisionRequest` 停靠确认 | 落盘结果或待确认 `DecisionRequest` | 终态 | 路径越界、脏文档冲突或补偿失败均阻断并如实回报 |
| A9-5 | UI → 本机偏好 | 用户切换档位 / 应用启动恢复会话 | 将显式选择按会话写入本机偏好；启动恢复各会话档位，新会话固定默认 `standard`；偏好缺失、非法或解析失败时回落 `standard` | 本机权限偏好与恢复后的 `AgentSession.permissionLevel` | 终态 | 本机存储不可用时仅本次运行生效，不影响后端按回合请求值 fail-closed 授权 |

<!-- REQ
req_id: REQ-AG-025
title: 内置离线地图引擎与跨格式地图资产
owner_module: AG
status: active
summary: 在活跃 AgentTurn 中提供统一的地图渲染能力（`visual.render_map`）：以后端 Rust 渲染器（`resvg`，离线、零网络）把高层地图规格（视口/区域、分级设色 `values`+色阶+断点、气泡、路线箭头、标签、图例、比例尺/指北针、主题色、输出尺寸）渲染为 SVG 与 2x PNG 资产并写入工作区受控资产目录；同一资产可经 DOCX（`object.insert_visual kind="geoMap"`）、PPTX（`slide_ops` 图片/地图对象）与 HTML（媒体嵌入）三种落点插入。世界/区域底图使用离线 Natural Earth 110m/50m/10m 并按视口懒加载；中国省级等行政边界只接受带合规元数据的授权底图（来源/审图号/生效日期），缺失时 fail-closed 拒绝出图，绝不以示意边界冒充合规地图——**首版因无自服务合规路径（编辑标准地图需送审）不交付中国专题图，仅保留适配槽位**。渲染过程不访问网络、不读取工作区文档正文，资产写入受工作区边界约束。
source_doc: REQ-CORE-002/016/022，2026-12-03 人类确认内置地图引擎基线（三格式统一；数据分级设色、中国省级、气泡路线、50m/10m 精度、HTML 交互；中国地图必须合规底图；Rust 端渲染）
acceptance: 模型可经 `discover_actions`/`invoke_action` 调用 `visual.render_map` 生成世界/区域地图（按视口使用 50m/10m），`values` 分级设色与图例一致且图例可读；同一地图资产可插入 DOCX/PPTX/HTML，重新打开后保留可编辑元数据（DOCX 保留 OOXML 元数据）；中国省级地图因无合规底图/审图号被拒绝并返回可读原因（首版不交付，不内置任何中国边界数据）；渲染全程零网络访问，资产仅落在工作区受控目录且不覆盖用户原有文件。
-->

| step_id | actor | input | action | output | next_step | exception |
|---|---|---|---|---|---|---|
| A10-1 | AG → ActionEngine | `discover_actions`/`invoke_action(visual.render_map, spec)` | 经 `ActionRegistry` 检索并按 `S1_ReversibleLocal` 裁决；校验 spec 字段与 `compliance` 元数据（中国省级缺审图号即失败关闭） | 通过校验的渲染任务 | A10-2 | 规格非法、区域越界或缺失合规元数据时返回可读原因，零副作用 |
| A10-2 | AG → MapRenderer（Rust） | 通过校验的 spec | 在后台线程加载离线底图（110m/50m/10m 懒加载）并渲染 SVG/PNG（2x），以 spec 哈希缓存 | 地图资产（SVG+PNG）与渲染告警 | A10-3 | 渲染失败或字体缺失时返回结构化错误，不写入半成品 |
| A10-3 | AG → WS | 地图资产字节 | 写入工作区受控资产目录（`.binder/assets/maps/`），返回资产引用 | 可引用的地图资产 | A10-4 | 路径越界、写入失败或同名冲突时中止并保留原文件 |
| A10-4 | AG → ED/DE/HTML | 资产引用 + 目标格式 | 按落点生成 DOCX `object.insert_visual`、PPTX `slide_ops` 或 HTML 媒体嵌入的受控提案；内容修改仍经 `DiffCard`/`html_edit` 裁决 | 待裁决的预览态 | 终态 | 目标格式不支持或锁冲突时拒绝并给出可替代落点 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-04 | v2.47 | 代理权限记忆收敛：按会话恢复用户显式选择，新会话固定回落 standard、不再沿用最近选择；同步 REQ-AG-024 摘要/验收与 A9-5。 |
| 2026-12-03 | v2.46 | 代理权限记忆（人类决策）：REQ-AG-024 的「新会话与重启回落 standard」改为按会话记住用户显式选择、新会话沿用最近选择；补充 A9-5 本机偏好恢复流程；单回合冻结、DiffCard 与工作区/删除硬门禁不变。 |
| 2026-12-03 | v2.45 | 内置地图引擎合规收敛：中国专题图首版不交付（无自服务合规路径），REQ-AG-025 摘要/验收同步。 |
| 2026-12-03 | v2.44 | 内置地图引擎 G1：新增 REQ-AG-025（内置离线地图引擎与跨格式地图资产：Rust 渲染、分级设色/气泡/路线、DOCX/PPTX/HTML 三落点、合规底图 fail-closed）及流程表 A10-1~A10-4，暴露项 AG-18。 |
| 2026-12-03 | v2.43 | 代理权限分级配置 G1：新增 REQ-AG-024（代理会话级三档权限级别配置：只读 / 标准 / 自主，自主档不绕过 DiffCard、显式删除指令免确认与模型自发删除须确认护栏）及流程表 A9-1~A9-4。 |
| 2026-12-03 | v2.42 | 通用多模态附件 G1：新增 REQ-AG-023（通用多模态附件消费、能力驱动路由与受控资产操作闭环）、流程表 A8-1~A8-5 与暴露项 AG-17。 |
| 2026-12-02 | v2.41 | HTML-UDE G1：新增 REQ-AG-022（独立 HTML 原生代理编辑三原语与运行态探针自检闭环）及 A7-1~A7-3 流程表。 |
| 2026-11-28 | v2.40 | AGENT-ACTION-ENGINE-V2 G1：新增流程 A6 与 REQ-AG-021（统一应用动作按需发现、副作用分级策略与自我能力认知）。 |
| 2026-09-01 | v2.32 | AG-MAPPING-REGISTRY-CLOSURE-01：将尚无 L2 设计的 REQ-AG-010/012/014/016 从 active 正式调整为 deferred，与 DESIGN_PENDING 事实一致；不改变需求正文、P1 能力边界或未来设计入口。 |
| 2026-06-11 | v1.0 | 初版（P3 首件）：AG 对话代理模块级 L1；声明 REQ-AG-001~005（单文档 chat 回合 / 工具调用回合 / 门禁网关前置 / 上下文组装 / 内联辅助与自动补全），承接 REQ-CORE-001/002/006/008/009 与 2026-06-11 人类归属决策（inline-assist/autocomplete 归 AG）；代表性流程 A1–A3；云薄端硬边界与唯一落盘路径锁定；G1 暴露清单 AG-01~05 |
| 2026-07-04 | v2.0 | 术语沿革澄清回写（人类裁决）：REQ-AG-001 更名「代理编辑回合（编辑模式）」、去单文档限定（默认当前文档+显式指向可跨/新建）；REQ-AG-005 更名「辅助续写与局部修改」（手动触发/防抖、局部修改多轮不持久化、续写单候选 50–100 字）；A-J1/A-J5 职责与边界澄清同步（文件树整理直接执行·删除须确认；构建移交判据=项目级构建意图，原对话窗口实现）；模块正式名「代理（Agent）」 |
| 2026-07-16 | v2.1 | 细化 REQ-AG-005：辅助续写改为 3 候选；新请求覆盖旧请求；局部修改无选区为光标插入，多轮只传上一轮候选结果与新指令；候选呈现按 ED 装饰层/overlay 语义归口，采纳经用户编辑路径 |
| 2026-07-16 | v2.2 | 补齐 REQ-AG-002 文件整理验收：移动/重命名/建目录属文件树结构操作，经 WS 边界工具直接执行；文档内容修改仍经 DE diff；删除须等待独立用户确认链路，不得由模型参数伪确认 |
| 2026-07-16 | v2.3 | 续修 REQ-AG-005 验收：辅助续写严格 3 候选、采纳位置固定为触发锚、采纳前校验前后文指纹，防抖默认 450ms，候选不足静默关闭 |
| 2026-07-16 | v2.4 | 补充 REQ-AG-005 浮层定位验收：视觉浮层须贴近光标/选区视觉锚点，辅助续写优先下方、局部修改优先选区上方并支持空间不足翻转 |
| 2026-07-16 | v2.5 | 补充 REQ-AG-005 交互锚生命周期：用户点击浮层外、移动光标或改变选区即关闭辅助续写/局部修改浮层，丢弃已返回或后续返回内容，不展示、不应用、不入历史 |
| 2026-07-17 | v2.6 | 关闭 AG-01：代理编辑历史持久化模型已在 AG G2/SYS 回写，锁定 app data workspace.db、全状态保留、标签元数据全恢复、内容懒加载、200MB 软归档 |
| 2026-07-16 | v2.6 | 补充 REQ-AG-005 缩放兼容验收：编辑器缩放只影响视觉锚点坐标，不压缩浮层 UI 尺寸；滚动、缩放、窗口 resize 后重算浮层位置 |
| 2026-07-16 | v2.7 | 修正 REQ-AG-005 稳定定位验收：浮层放置采用静态尺寸模型，不使用运行时 DOM 测量反向驱动状态；局部修改初始态避免过大高度预估，辅助续写触发后必须稳定显示生成中浮层 |
| 2026-07-16 | v2.8 | 修正 REQ-AG-005 辅助续写失败态：候选不足 3 条时不展示半候选、不允许采纳，但保留轻量空态，避免触发后浮层瞬间消失 |
| 2026-07-17 | v2.9 | 加固 REQ-AG-005 辅助续写输出契约：保持 3 候选产品要求，补充 JSON/编号文本解析容错、failure_reason 内部诊断与隐私安全日志要求 |
| 2026-07-17 | v2.10 | 收敛 AG-ASSIST 诊断链：failure_reason 必须穿透后端、service、assist 状态与空态诊断点，不得被统一“暂无可用续写”吞没 |
| 2026-07-28 | v2.11 | BDocx TableCellShading：REQ-AG-002 纳入 `list_tables→table_ops` 表格语义链，以及单元格底纹的严格颜色、合并锚、动态能力与基准校验验收。 |
| 2026-07-29 | v2.12 | BDOCX-IMAGE-AGENT-EDIT-01：REQ-AG-002 纳入 `list_images→image_ops`、活动 BDocx 基线、Block/image/source hash 校验、结构化 Diff 和项目源文件保护。 |
| 2026-07-30 | v2.13 | 图片代理编辑闭合审计：REQ-AG-002 同步 manifest 1.4.0，补齐缩放/移动/对齐组合、import_image_asset、edit_blocked 和非视觉识别边界。 |
| 2026-08-06 | v2.14 | MODEL-CONFIG-01：新增 REQ-AG-006 能力模型独立配置（四类 agent 能力各自可独立配置模型；预设/BYOK 来源分层；密钥语义不变） |
| 2026-08-07 | v2.15 | MODEL-CONFIG-TERM-01：REQ-AG-006 中「构建 BuildMode」中文称呼同步为「代理构建 BuildMode」（TERM-AG-007 zh 更名） |
| 2026-08-08 | v2.16 | 定义 AG 1.0 EP 能力基线：收敛为当前文档优先、用户持续裁决的文档编辑 Agent；明确发布阻断/可选/延期能力；REQ-AG-002 增本轮最小工具允许集，REQ-AG-003 锁真实服务端 GatePassed，REQ-AG-004 增结构化本轮意图与 data-only 上下文边界 |
| 2026-08-13 | v2.17 | 依据 1.0 能力基线与 REQ-CORE-010，同步为“受控预览进入 LogicalState→裁决提案→显式保存”链路；新增 REQ-AG-007（Agent 运行时/意图/会话隔离）和 REQ-AG-008（新建文档意图与未保存逻辑状态协同），并把 AST/KB/TPL 自动注入排除在 1.0 主链外。 |
| 2026-08-13 | v2.18 | AG-1.0-R2-REQUIREMENTS-01：CAP-01~04 进入 P0；扩展 REQ-AG-001/004 的回答、分析、终态与两阶段读取边界，并新增 REQ-AG-009 承接项目报告、编辑器事实、LogicalState/DiskState 新鲜度及 M1/M2/M4 多文档范围。 |
| 2026-08-13 | v2.19 | AG-1.0-R3-REQUIREMENTS-01：原生 DOCX 限制为只读分析，编辑意图转为创建 BDocx 编辑副本 Proposal；表格/图片工具限定 HTML 编辑文档与 BDocx 处理副本，原生 DOCX 不获得写工具。 |
| 2026-08-13 | v2.20 | R3 自检收紧：当前文档编辑仅承诺内容与基础结构；HTML/BDocx 的具体样式修改必须等待样式矩阵确认。 |
| 2026-08-14 | v2.21 | AG-1.0-R3-STYLE-REQUIREMENTS-01：HTML/BDocx 样式矩阵进入 AG L1；字符基础样式 P0，颜色/突出显示、段落样式、字号与字体族 P1，字体族含 BDocx；验证为实现后开放门槛。 |
| 2026-08-14 | v2.22 | AG-1.0-R4-NETWORK-REQUIREMENTS-01：新增 REQ-AG-010，固定 CAP-14 为用户显式触发的 P1 受控公开网页研究；默认仅发送查询或用户提供的 URL，外部资料为 data-only 且来源可追溯，爬虫、认证/交互、下载/导入和内网访问继续排除。 |
| 2026-08-14 | v2.23 | AG-1.0-R4-STRUCTURE-REQUIREMENTS-01：新增 REQ-AG-011；建目录、单文件重命名/移动改为结构 Proposal→逻辑文件树→逐项显式保存，接受不再直写；现有直接结构工具列为后续迁移债务。 |
| 2026-08-14 | v2.24 | AG-1.0-R4-CONVERSION-REQUIREMENTS-01：新增 REQ-AG-012；仅 TXT→Markdown、Markdown→TXT 可生成目标副本转换 Proposal，来源不改写、目标预览后走新建逻辑文档与显式保存链；Markdown→TXT 明示有损，HTML 与通用 DOCX 转换不授予工具。 |
| 2026-08-14 | v2.25 | AG-1.0-R4-DELETE-MULTIDOC-REQUIREMENTS-01：新增 REQ-AG-013/014；删除/恢复只生成红色逻辑暂存与可恢复 Proposal，接受不删除、显式保存才执行且无永久删除；多个既有文档先确认冻结目标清单，再逐项 Proposal/裁决/保存，不提供批量接受、批量保存或跨文档事务。 |
| 2026-08-14 | v2.26 | AG-1.0-R5A-RUNTIME-REQUIREMENTS-01：扩展 REQ-AG-007，承接 REQ-CORE-016 的唯一 profile、澄清等待、全活动态取消/首终态锁存、IntentResult 最小授权、非推理可见事件、AgentSession 隔离和本地事实历史；当前运行时差异只登记为 DESIGN/实现迁移债务。 |
| 2026-08-14 | v2.27 | AG-1.0-R5B-TASK-ORCHESTRATION-REQUIREMENTS-01：新增 REQ-AG-015，承接受限 TaskRun、复杂目标多步骤/多 AgentTurn、真实工作状态、同文档连续 Proposal 的 LogicalState 接力、前卡失效、背景 pending 限制、取消与中断新回合重试；队列/自动续跑/事务均明确排除。 |
| 2026-08-14 | v2.28 | AG-1.0-R5C-MEMORY-EXTERNAL-READ-REQUIREMENTS-01：新增 REQ-AG-016/017；外部文件仅在用户显式附加且有可用只读解析路径时作为当前任务 data-only 内容消费，项目记忆仅由用户显式选择引用；Agent 1.0 不自动读盘、复读、写入、提议、检索或注入长期记忆。 |
| 2026-08-21 | v2.29 | 工作区资源操作基线重构：REQ-AG-002/008/011/013 改为 WorkspaceOperationPlan + DecisionRequest 前置裁决、确认后 WS 直接修改 DiskState；新建文档采用 CreateDocumentBundle，资源创建后初始内容继续遵循 Diff 生命周期；统一恢复入口为 WorkspaceTimeline。 |
| 2026-08-27 | v2.30 | AG-CONFORMANCE-GOVERNANCE-S1：将新建文档唯一化为 REQ-AG-008 CreateDocumentBundle 路径；明确澄清补充继续原 AgentTurn；限定简单目标只使用 AgentTurn，复杂或跨执行片段目标才建立 TaskRun/TaskPlan；将实现对齐留给后续独立 Scope。 |
| 2026-08-31 | v2.31 | AG-DOC-CONSOLIDATION-01：本文收敛为 AG 模块需求真源，上游范围唯一指向 R-CORE-X-D-02；四个模型偏好仅保留配置槽位，Agent 1.0 不因 Build 偏好产生新入口或能力；移除本文中重复的实现合同。 |
| 2026-09-03 | v2.33 | AG-ADAPTIVE-RUNTIME-REQ-01：在既有范围内收敛模型/运行时职责，IntentResult 去授权化，CapabilityGrant 动态化，TaskRun/TaskPlan 投影化，ProjectReport 证据派生化，并固定 ProposalBatch 下可独立裁决的 DiffCard 分组。 |
| 2026-10-26 | v2.34 | REQ-AG-008：明确零字节 TXT 的无初始内容例外；仍经 WorkspaceOperationPlan/DecisionRequest 前置裁决，但不生成无变化的初始 Diff，其他新文档绑定创建不变。 |
| 2026-11-09 | v2.35 | DOCX-NATIVE-ALIGNMENT-01：统一 §3、`REQ-AG-001/002/014` 使用正式术语 `BDocx` / `EditDraft`（`*.draft.docx`），清理禁用别名 `编辑副本`/`处理副本`。 |
| 2026-11-23 | XLSX G1 | 同步标准 XLSX 编辑的产品边界与模块验收。 |
| 2026-11-23 | v2.36 | Phase 2 人类裁决激活 REQ-AG-010：活跃 AgentTurn 默认开放经云网关代理的受控公开网页研究（web_search / web_fetch），保持双重 SSRF 守卫、仅出站查询/URL、[DATA-ONLY] 隔离与来源可追溯。 |
| 2026-11-23 | v2.37 | Phase 2 人类裁决激活 REQ-AG-012：开放 TXT <-> Markdown 目标副本格式转换提案工具（propose_format_convert），经 CreateDocumentBundle 前置裁决、绝不改写来源并明示有损边界。 |
| 2026-11-23 | v2.38 | DOC-SYNC：同步 §8 需求状态汇总段（REQ-AG-010/012/018 已 active，仅 REQ-AG-014/016 为 deferred）。 |
| 2026-11-27 | v2.39 | AGENT-VISUAL-WORKBENCH G1：新增流程 A4/A5、REQ-AG-019（视觉感知与排版自检闭环）与 REQ-AG-020（工作台协同操控与交互导览），补充 AG-16 待设计项并更新 §8 状态。 |
| 2026-12-06 | v2.40 | AG-WAVE3-FIX-01：按人类裁决更新 REQ-AG-009，退场原聊天面板 `ProjectReport` 覆盖核对胶囊展示与派生要求，保留底层 `EvidenceLedger` 只读证据真源。 |
