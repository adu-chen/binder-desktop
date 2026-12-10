---
文档编号：CORE-C-R-01
文档状态：A
负责模块：CORE
文档职责：ADU 派生检索索引
上游约束：ADU.md、ADP.md、AGENTS.md
直接承接：ADU / ADP / AGENTS 的规则、链路、代码块检索
使用边界：不定义治理规则，不定义开发过程，不替代 ADU.md、ADP.md 或 AGENTS.md
变更要求：运行 npm run governance:generate 刷新自动生成区
---

# ADU 派生检索索引

本文件由 `governance:generate` 自动生成。
所有索引内容来自设计文档标注块、源代码 @GOV 标注、测试覆盖注释和 triage 报告。
运行 `npm run governance:generate` 刷新。

边界：
- ADU.md 是静态治理规则源。
- ADP.md 是开发过程运行时协议。
- AGENTS.md 是 AI 会话入口与执行路由协议（CLAUDE.md 为退役兼容指针）。
- ADUS.md 只提供派生检索索引，不定义规则、不定义过程、不承载人类裁决。

自动生成边界：
- `## 【自动生成区】` 之前仅保留元信息头部，包括文档头、边界说明和变更记录。
- 元信息头部不得写入规则、链路、模块、约束、裁决或索引内容。
- `## 【自动生成区】` 及之后内容禁止人工编辑，应由 `npm run governance:generate` 刷新。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-09 | v1.0 | 初始版本 |

---

## 【自动生成区】

<!-- 自动生成。禁止人工编辑。-->
<!-- 运行：npm run governance:generate -->
<!-- 最后生成时间：2026-12-10T12:47:25.694Z -->

### 模块编码表

| module_code | module_name | description | 来源文档 |
| --- | --- | --- | --- |
| PCG | 产品能力图谱 | 将产品能力、格式/角色变体、验收点、治理引用和验证证据组织为单一注册表，并生成产品沙盘和审计结果 | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md |
| CORE | 核心 | 项目核心与治理，跨模块产品级定义 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| SYS | 系统底座 | 整体架构、IPC 协议、跨模块契约与模块编码基线 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| WS | 工作台 | workspace 生命周期、文件 I/O、缓存、pending_diffs 持久化、文档级时间轴与历史回溯 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| ED | 编辑器 | 编辑器运行时（TipTap 富文本与 BDocx/HTML-UDE 编辑、PPTX 页面对象编辑、标准 XLSX 副本会话编辑） | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| DE | Diff Edit | diff 生成、审阅、接受/拒绝/过期终态 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| AG | 代理（Agent） | 代理编辑（AgentEdit）面板：编辑/构建双模式回合、工具调用、辅助续写与局部修改 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| CBT | 构建（Build） | 项目蓝图与多文件文档项目构建、构建中断、构建移交/回落（旧称 Chat Build / Chat↔Build 接管，2026-07-04 更名） | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| DOC | 文档转换 | 原生 OOXML 文档解析、生成、块级写回与受控文本格式转换 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| PRV | 预览输出 | 原生 .docx/PPTX 与 Excel/PDF/音视频只读预览（零 LibreOffice）+ 打印与纯 Rust 导出 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| REF | 引用 | 引用（@mention）解析与上下文注入 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| AST | 记忆 | 本地记忆协同 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| KB | 知识库 | 本地知识库 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| TPL | 模板 | 模板与工作流 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| ACCT | 账号 | 账号、认证、会话（云端认证客户端） | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| ENT | 订阅门控 | 订阅门控、用量与 AI 网关客户端 | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |

### 规则域注册表

| domain_code | description | 来源 |
| --- | --- | --- |
| STATE | 状态语义、生命周期、阶段闭合 | 内置 |
| DATA | 数据结构、字段定义、schema | 内置 |
| PERSIST | 持久化、恢复、重建 | 内置 |
| VERIFY | 验证、审计、一致性检查 | 内置 |
| GOV | 文档治理、命名、变更控制 | 内置 |
| OBS | 可观测性、错误处理、恢复 | 内置 |

### 需求注册表

| req_id | title | owner_module | status | summary | 来源文档 |
| --- | --- | --- | --- | --- | --- |
| REQ-CORE-001 | 本地优先存储与 workspace 边界 | CORE | active | 用户内容全部本地存储，workspace 是文件操作/搜索/diff/上下文读取的唯一边界 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-002 | 对话生成文档提案并由人类裁决 | CORE | active | AI 文档修改以 diff/ChangeProposal 呈现并由用户接受或拒绝；受控预览可更新可编辑的文档逻辑状态，显式接受不重复应用或直接写盘，而保存有效 pending 预览等同接受并写盘；Agent 1.0 只包含 `agent-edit-1.0` 的代理编辑与工具调用，构建由独立后续 Profile 承接 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-003 | agent 多文件文档项目构建（CBT） | CORE | active | 支持 agent 跨多文件构建文档项目（对话阶段→项目蓝图→显式触发→计划确认→执行），含构建中断与构建移交/回落（旧称 Chat↔Build 接管，2026-07-04 更名） | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-004 | 原生 DOCX 只读预览与 BDocx DOCX 2.0 原生 OOXML 双轨编辑 | CORE | active | 原生 DOCX（非 BDocx）与 BDocx（原生 DOCX 的编辑草稿 `*.draft.docx` 及通过 Binder 文件树/Agent 新建的 `.docx`）采用清晰双轨：原生 DOCX 在 PRV 以统一前端 OOXML 引擎（`src/docxEngine/`）只读分页预览并保护源文件不被直接写回，支持即时创建或打开编辑草稿（EditDraft）并进入 ED；BDocx 直接进入 ED，彻底切换至 DOCX 2.0 零 HTML 链路——由统一 OOXML 引擎直接解码为 ProseMirror 原生编辑模型并执行原包外科手术式 OOXML 写回，经 Rust 后端 `ooxml_validator` 硬门禁校验与 WS 原子落盘，彻底退役 BDocx HTML 中转路径与 S10 中间轨（工作区独立 `.html`/`.htm` 文件属独立业务分支 `html_file`，不受影响），零 LibreOffice/Pandoc 外部子进程依赖。PRV 提供 `md/txt ↔ docx` 纯 Rust 导出与系统打印；Excel/PPT/音视频仅预览、打印与导出，普通 PPTX 编辑另见 REQ-CORE-020，标准 XLSX 新建及副本编辑见 REQ-CORE-021 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-005 | 本地智能资产（记忆/知识库/模板） | CORE | active | 记忆协同、知识库、模板工作流均本地存储与运行 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-006 | 引用解析与上下文注入（@mention） | CORE | active | 用户可通过选区、工作区文档/标签、会话标签等显式引用向 Agent 提供可追溯的 data-only 上下文；引用在发送时冻结身份、锚、范围和版本，不自动获得编辑权限。外部资料与外部文件读取不属于本要求的 P0 范围 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-007 | 文档级时间轴与历史回溯 | CORE | active | 提供文档级版本时间轴与历史回溯/还原（v1 范围，归 WS） | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-008 | 账号认证、订阅门控与 AI 网关（云薄端） | CORE | active | 登录/订阅校验为调用模型硬门；密钥仅服务端持有，客户端不持密钥、不可绕过门禁；套餐经网关计量，BYOK（v1 GA 纳入）经网关透传不计额度但仍需有效订阅 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-009 | 离线边界 | CORE | active | 编辑/预览/打印/本地功能离线可用；AI 功能需在线鉴权 + 有效订阅 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-010 | 文档逻辑状态优先与新建文档绑定生命周期 | CORE | active | 普通文档内容修改仍首先作用于 LogicalState 并遵守内容 Diff 后置裁决。Agent 新建文档是受前置裁决的 WorkspaceOperation：初始内容在确认前生成并冻结，用户确认后先创建 DiskState 空文件并记录资源操作历史，再打开标签、建立 LogicalState 并投影绑定初始内容 Diff。绑定初始 Diff 遵守普通内容 Diff 生命周期；只有文件身份、空文件磁盘基线和 LogicalState 版本均未推进时，拒绝才可补偿删除本次创建文件 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-011 | Agent 1.0 的项目与文档上下文感知 | CORE | active | Agent 1.0 P0 必须支持基础聊天/任务交互、工作区概览与可复核项目分析、当前编辑器状态感知，以及当前文档、显式引用和未打开工作区文档的受限阅读与比较。项目分析默认先读取结构概览，模型再按任务与现有证据选择最小必要正文；运行时记录实际读取证据并派生项目报告。已打开文档以 LogicalState 为准，未打开文档才读取 DiskState 并标明读取时点/新鲜度 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-012 | 工作区资源操作的前置裁决与磁盘提交 | CORE | active | 创建文档/文件夹、重命名、移动、删除和恢复统一属于 WorkspaceOperation。系统先只读统计目标、影响和基线并冻结 WorkspaceOperationPlan，由 DecisionRequest 前置裁决；用户确认且执行前再核验成功后，WS 直接改变 DiskState，不生成资源 DiffCard或再次等待接受。批量操作采用失败即停和反向补偿，不承诺文件系统级严格事务 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-013 | 最小格式转换与目标副本生命周期 | CORE | active | Agent 1.0 P1 仅支持 TXT→Markdown 与 Markdown→TXT 的受控格式转换，转换一律创建新的目标副本且不改写来源。已打开来源读取当前 LogicalState，未打开来源读取 DiskState 并标明读取时点；预览成功后建立目标 LogicalState 与标签，接受只裁决转换 Proposal，显式保存当前目标才写入目标 DiskState。Markdown→TXT 为有损转换，必须明示损失边界 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-014 | 工作区时间轴中的资源删除与恢复 | CORE | active | 删除与恢复是 WorkspaceOperation：完整影响清单和资源快照在确认前冻结，DecisionRequest 前置裁决后重新核验并直接改变 DiskState。产品不建设第二套撤销入口，而将现有文档时间轴扩展为统一 WorkspaceTimeline；资源节点保存前后路径、目录清单、内容/元数据快照和逐项执行回执，由类型化还原器前进式恢复。永久清理历史快照不属于 Agent 1.0 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-015 | 多个既有文档的受控独立编辑 | CORE | active | Agent 1.0 P1 可修改用户明确选定或确认候选清单后的多个既有、已保存且可编辑文档；目标清单在确认后冻结，不得动态扩展。每个目标独立生成 Proposal、基准、预览、裁决、保存与失败结果，并逐目标遵循 LogicalState/DiskState 三分流；不提供批量接受、批量保存、跨文档全有或全无事务。范围仅含 TXT、Markdown、HTML 与 BDocx，不含原生 DOCX、删除/文件树整理/格式转换混合操作 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-016 | Agent 运行时、分级动态授权与会话隔离 | CORE | active | Agent 1.0 P0 只能以 agent-edit-1.0 启动；未知或缺失运行配置必须在模型、工具与 Proposal 前失败关闭，Build/CBT 保持 P2。每个用户发送对应一个 AgentTurn，澄清为等待用户输入的非终态，取消可在任一活动阶段生效，首个终态后迟到事件/工具不得产生副作用。模型负责结合当前输入与真实工具证据形成并持续更新 IntentResult、按需发现并选择动作及调整路线；IntentResult 只表达任务目标、编辑目标候选、预期副作用、所需上下文、歧义与确认点，不授予工具权限。运行时通过统一 ActionPolicyEngine 严守 3 条硬门禁（工作区/密钥/订阅边界、不可逆内容写入经 Diff Edit 与破坏性/外部操作经 DecisionRequest、外部与引用数据仅限 data-only），并在硬门禁之内按副作用分级（S0 纯只读与 S1 可逆本地动作默认开放、S2 内容提案经 Diff Edit、S3 破坏性/外部操作经前置 DecisionRequest）结合 profile、注册目录、显式目标、Gate、预算和终态计算并逐次校验 CapabilityGrant。用户只见结构化任务事件，不见模型内部推理；workspace/AgentSession/AgentTurn 三层隔离，历史与编辑事实本地保存 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-017 | 受限复合任务、真实进度与连续 Proposal | CORE | active | 简单目标由单个 AgentTurn 完成；复杂或跨执行片段目标可形成 TaskRun，作为同一用户目标、当前路线、阶段、已完成事实、等待点与关联 AgentTurn/Proposal 的可观察投影。模型可依据新证据更新后续路线，运行时从事件事实投影 TaskRun/TaskPlan，不以静态计划调度模型、不预授权未来工具，也不自动跨确认点、跨重启或脱离用户续跑。明确的同文档复合目标可连续产生 Proposal：后续 Proposal 必须读取最新 LogicalState，成功预览推进基准并使前卡失效、保留历史且不可再裁决；连续卡不构成补丁栈或任务级回滚。无 LogicalState 的背景 pending Proposal 不得作为后续编辑输入。用户可辨别真实执行、等待补充、等待卡片裁决、中断可重试及终态，且不见模型内部推理 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-018 | 受控外部文件内容读取 | CORE | active | Agent 1.0 以 P1 提供用户显式附加/选择的外部文件内容读取。只有系统当时具备可用只读解析能力的格式，才可在当前用户任务中形成可追溯的一次性 data-only 内容引用；不支持或不可读的文件只保留元数据引用并如实说明。系统不得扫描外部目录、自动再次读取、导入或编辑外部文件；外部内容不授予写入或执行权限，也不默认写入会话历史或项目记忆 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-019 | 用户管理的本地项目长期记忆 | CORE | active | Agent 1.0 以 P1 提供 workspace 隔离、本地保存的项目长期记忆；用户可创建、查看来源、编辑、删除和关闭条目。它不是会话/编辑事实或外部文件的自动副本。Agent 1.0 不自动写入、不生成写入提议、不按相关性自动检索或注入；只有用户明确选择的记忆条目，才可作为 data-only 引用进入当前 AgentTurn | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-020 | 普通 PPTX 的人工编辑、代理编辑与整稿构建 | CORE | active | 首版一次交付 ED-M-D-02 定义的 F1–F9，人工与代理共用对象操作，逐批可见、每轮每稿裁决。 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-021 | 标准 XLSX 工作簿编辑 | CORE | active | 工作区支持新建标准 XLSX 与显式创建可编辑副本。原件只读，手工与代理共享文件会话，代理沿用 Diff Edit。 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-CORE-022 | Agent 视觉感知、工作台具身协同与统一应用动作引擎 | CORE | active | 面向产品内写作与排版场景，为 Agent 提供「视觉理解与排版自检（P0）」「工作台视图与导航协同操控（P1）」「交互导览与受控弹窗（P2）」以及「统一应用动作引擎与按需能力发现（V2）」能力（不含研发期 UI 测试自动化与通用 OS Shell 逃逸）。感知侧分层提供结构化工作台快照（L1）、渲染布局与样式体检探针（L2）及按需局部真实渲染视觉捕获（L3，无需系统录屏权限），并在 Diff Edit 受控预览阶段支持带轮次预算上限的排版自检修正，纯文本模型自动降级至 L1+L2。能力发现与执行侧通过统一 ActionRegistry 聚合 Binder 后端 Rust 领域能力与前端已挂载 UI 动作，以常驻核心原语 + 按需检索（discover_actions）与统一执行（invoke_action）替代静态工具表膨胀；全引擎严格遵守 3 条硬门禁与四级副作用裁决（S0 纯只读与 S1 可逆本地动作默认开放，S2 走 Diff Edit，S3 走 DecisionRequest），并以编译期能力句柄隔离防止元数据误标越权；所有可见 UI 动作必须可感知、不抢占用户当前输入焦点且随回合取消立即作废。 | docs/00_core/A-CORE-C-D-01_产品概述.md |
| REQ-ACCT-001 | 登录登出与会话生命周期 | ACCT | active | 承接 SM-SYS-01 会话段运行时：登录（loginOk 持有 SessionToken）/登出（清会话）/会话过期（sessionExpire 回未认证）；客户端不重定义会话状态机 | docs/01_modules/ACCT/A-ACCT-M-D-01_账号会话功能需求描述.md |
| REQ-ACCT-002 | 会话令牌安全持有与续期 | ACCT | active | SessionToken 经系统安全存储持有（不明文落盘、不入日志），按云契约续期，失效即清除；令牌仅用于门禁与网关调用（经 ENT/SYS 契约） | docs/01_modules/ACCT/A-ACCT-M-D-01_账号会话功能需求描述.md |
| REQ-ACCT-003 | 认证态供给 | ACCT | active | 向 ENT（门禁提交需令牌）与上层模块供给认证态查询与变更通知；统一错误形状中 reauth_required=true 一律触发重认证流程，不静默吞掉 | docs/01_modules/ACCT/A-ACCT-M-D-01_账号会话功能需求描述.md |
| REQ-ACCT-004 | 离线行为 | ACCT | active | 未认证或断网不影响编辑/预览/本地功能；仅 AI 链路按门禁语义受限；断网时不反复弹认证打扰 | docs/01_modules/ACCT/A-ACCT-M-D-01_账号会话功能需求描述.md |
| REQ-AG-001 | 代理编辑回合（编辑模式） | AG | active | 提供代理多轮回合（编辑、回答与分析）：上下文组装、流式回显、任务澄清、回合中断/取消和重试；AI 修改建议交 DE 生成 pending_diff，AG 不直接写盘；默认目标当前文档，用户显式指向可跨既有文档，有初始内容的新建文档按 REQ-AG-008 的 CreateDocumentBundle 前置裁决路径执行，明确零字节 TXT 按同一 WorkspaceOperationPlan 前置裁决路径直接创建。原生 DOCX 只读，编辑请求转为创建 EditDraft（*.draft.docx）的受控新建流程 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-002 | agent 工具调用回合 | AG | active | 支持模型依据当前输入、上下文和工具证据自适应选择下一工具、澄清或结束的调用循环；每次调用由运行时按 profile、工具注册、显式目标、格式/动态能力、DecisionRequest、Gate、预算、取消与终态计算并校验当前 CapabilityGrant，循环可中断且有上限。文档内容写入必须走 DE diff 路径；HTML 编辑文档与 BDocx 的已确认样式、表格和项目图片修改生成受控结构化 Diff；原生 DOCX 不获得写工具；WorkspaceOperation 只能生成计划并前置裁决，确认后由 WS 再核验并直接修改 DiskState；新建、多既有文档和格式转换分别遵循 REQ-AG-008/014/012 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-003 | 模型调用门禁与网关前置 | AG | active | AG 的每一次模型调用（代理/工具回合/局部修改/辅助续写）必经订阅门禁（SM-SYS-01 GatePassed）并经 AI 网关发起；无有效订阅或断网时明确拒绝，无客户端绕过路径 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-004 | 上下文组装与注入消费 | AG | active | 模型先基于当前输入和已知事实形成结构化 IntentResult，并可随工具证据更新任务类型、目标候选、预期副作用、所需上下文、歧义与确认点；运行时据此组装当前编辑器 LogicalState、REF 显式引用、同会话必要历史与按策略启用的本地补强资产。项目分析先消费工作区概览，正文按任务需要和预算最小化读取；上下文读取一律经 WS 且限定 workspace 内，不可信文档/引用/知识仅作为数据 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-005 | 辅助续写与局部修改 | AG | active | 承载辅助续写（Autocomplete）与局部修改（InlineAssist）业务回合（2026-06-11 归 AG；2026-07-04 澄清定义；2026-07-16 人类确认细化）：快捷键手动触发（防抖/防重）发起轻量模型调用（同过门禁）；新请求覆盖旧请求；辅助续写一次严格返回 3 个 50–100 字候选；局部修改支持选区/光标两态（无选区为光标插入）、弹窗内多轮、对话不持久化，多轮只传上一轮候选结果与新指令；候选经 ED 装饰层/overlay 语义呈现，视觉浮层必须贴近光标/选区视觉锚点并支持上下翻转，不得仅钳制到编辑器窗口边缘；浮层放置采用稳定静态尺寸模型，尺寸应贴近初始输入态/候选态的真实控件大小，不引入运行时测量反向驱动状态；编辑器缩放只影响视觉锚点坐标，不得压缩浮层控件尺寸，滚动/缩放/窗口尺寸变化时应重算浮层位置；采纳作为用户编辑操作进入编辑模型；采纳位置固定为触发瞬间捕获的文档/block/字符锚，不跟随采纳时光标；用户点击浮层外、移动光标或改变选区即视为放弃本次辅助回合，关闭浮层并丢弃已返回或后续返回内容 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-006 | 能力模型独立配置 | AG | active | 模型设置可为辅助续写 Autocomplete、局部修改 InlineAssist、代理编辑 AgentEdit，以及后续 Profile 的代理构建 BuildMode 分别保存 provider/model 偏好，首次默认跟随全局默认模型、可显式指定覆盖；已选模型不可用时须提示并停止调用，不得静默回退；AgentTurn 开始后固定模型，确认、澄清及预览续行不可切换；模型分预设（云端下发、订阅可调用）与 BYOK（用户自带密钥、网关代持）两类来源分层呈现与选择；保存 BuildMode 偏好不代表 Agent 1.0 启用 Build 调用，模型配置的密钥语义仍受 X-FORBID-001 约束（客户端不持密钥） | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-007 | Agent 运行时、意图与会话基础能力 | AG | active | 提供可恢复、可观察的 Agent 运行时：仅 `agent-edit-1.0` 可启动，未知或缺失 profile 在 Gate、provider、工具和 Proposal 前失败关闭；每次用户发送形成独立 AgentTurn，澄清是等待用户输入的非终态，取消可在任一活动阶段生效且首个终态后迟到事件/工具无副作用。模型维护可更新 IntentResult、选择工具并依据证据调整路线；运行时维护事实、动态 CapabilityGrant、Gate、预算、副作用、取消与终态。AgentSession 是消息、append-only 任务事件、工具/DiffCard、引用与未保存上下文的展示、持久化和恢复隔离边界 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-008 | 新建文档意图与 CreateDocumentBundle 协同 | AG | active | 对明确且有初始内容的新建文档意图，AG 在确认前完成目标路径、资源计划和初始内容生成，形成 CreateDocumentBundle；DecisionRequest 确认后由 WS 重新核验并创建空的目标 DiskState，ED 打开标签，随后 DE/ED 以该磁盘基线生成并预览初始内容 Diff。用户明确要求零字节 TXT 时只冻结单文件、无初始内容的 WorkspaceOperationPlan；DecisionRequest 确认后由 WS 重验并直接创建零字节文件，不生成无变化的初始 Diff。资源创建授权与内容 Diff 裁决相互独立 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-009 | 项目感知、编辑器事实与受限文档分析 | AG | active | Agent 1.0 提供 P0 项目感知和阅读分析：先获取 workspace 结构概览，再由模型按用户任务和当前证据选择最小必要正文读取；运行时记录每次读取的目标、来源、状态时点、结果与失败，并登记至只读 EvidenceLedger（原聊天面板 ProjectReport 胶囊已于 Wave 3 退场）。Agent 同时消费当前 workspace、活动文档、打开标签、脏态、保存基准、任务所需选区和关联 Proposal；当前/已打开文档以 LogicalState 为准，未打开文档才按受限 workspace 读取 DiskState | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-010 | 受控网络研究与来源化分析 | AG | active | 在活跃 AgentTurn 中默认开放受控公开网页研究能力（web_search / web_fetch），支持模型按任务需要检索并有限读取公开网页，并以标题、域名、URL、获取时间可追溯地输出分析；外部资料始终为 data-only，可支持回答或 ChangeProposal，但不直接获得编辑或写入能力 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-011 | 工作区资源操作计划与前置裁决 | AG | active | 对创建文件夹、创建文档、删除、重命名、移动等明确的工作区资源整理请求，AG 只生成不可变 WorkspaceOperationPlan 与影响说明，并以 DecisionRequest 请求前置授权；确认后由 WS 对目标、来源、冲突、递归清单、脏会话和基线重新核验，再直接修改 DiskState。工作区资源操作不生成内容 DiffCard，也不等待后续“保存文件树” | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-012 | 最小格式转换提案 | AG | active | 对用户明确提出的 TXT→Markdown 或 Markdown→TXT 请求，AG 先以冻结来源生成转换结果，并将目标资源创建与初始内容绑定为 CreateDocumentBundle；已打开来源以当前 LogicalState 为输入，未打开来源以标明读取时点的 DiskState 为输入。DecisionRequest 必须展示来源、输入/输出格式、目标路径和保真或损失说明，AG 不改写来源 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-013 | 删除与恢复的前置裁决 | AG | active | 对用户明确提出的已保存文件或文件夹删除/恢复请求，AG 生成包含冻结影响清单、递归数量、来源快照和恢复信息的 WorkspaceOperationPlan，并通过 DecisionRequest 取得前置授权；确认后 WS 重新核验并直接修改 DiskState，同时写入统一 WorkspaceTimeline。永久清理不属于 Agent 1.0 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-014 | 多个既有文档的目标计划与逐项 Proposal | AG | deferred | 对多个既有文档的修改请求，AG 必须先呈现候选或用户显式选择形成的目标计划，待用户确认后冻结目标成员、路径和身份；随后只对 TXT、Markdown、HTML 与 BDocx 逐目标生成独立 Proposal。每个目标的读取状态、基准、预览、裁决、保存和失败独立，AG 不把未声明文档或后续搜索结果加入目标集 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-015 | 受限复合任务编排与真实工作状态 | AG | active | 简单目标只由单个 AgentTurn 完成，不创建 TaskRun 或 TaskPlan；复杂或跨执行片段目标才建立 TaskRun，并将模型当前路线、已完成事实、等待点及关联 AgentTurn/Proposal 投影为可观察 TaskPlan。模型可根据新证据更新未执行路线；运行时不按静态计划调度、不预授权后续工具、不自动重试、不跨确认点或重启续跑。每次实际动作仍按当前 profile、目标、上下文、CapabilityGrant 和确认点重新校验。明确的同文档复合目标可连续生成 Proposal，但后续卡只以最新 LogicalState 为基准，前卡因基准推进失效；用户只见事件支持的真实状态，不见内部推理 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-016 | 受控外部文件内容消费 | AG | deferred | 对用户明确附加外部文件且当前系统存在可用只读解析路径的任务，AG 只消费 REF 提供的当前任务一次性 data-only 内容引用，并在输出中保持来源、已读/未读和不确定性可见。外部文件内容不等于 workspace 文档、编辑目标、写入权限或可浏览文件系统；不支持/不可读文件只能按元数据说明，不能伪称已分析 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-017 | 显式项目记忆引用消费 | AG | active | AG 只消费用户在当前 workspace 中明确选择、由 REF 提供的项目记忆条目；该条目作为当前 AgentTurn 的 data-only 上下文，保留来源和用户选择事实。Agent 1.0 不创建、提议写入、更新、删除、按相关性检索或自动注入长期记忆；外部文件、会话历史和编辑历史不自动转存为项目记忆 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-018 | 标准 XLSX 范围读取与提案 | AG | active | 读取已授权可编辑工作簿概览与范围，以值、公式、清空提出类型化批次；越权或无效批次返回原因。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-019 | 视觉感知与排版自检闭环 | AG | active | 在活跃 AgentTurn 中按需提供三层只读视觉感知工具：L1 工作台结构化状态快照、L2 渲染布局与样式体检探针（页数、溢出、断页/孤行、图片异常、PPTX 越界/重叠、实际生效字体字号）、L3 局部真实渲染视觉捕获（复用既有 vision 能力检测、固定视觉 Token 计价与 DATA-ONLY 附件管道）。支持在 Diff Edit 受控预览阶段对 BDocx/PPTX 等排版修改执行受轮次预算硬上限约束的自检修正闭环；模型不支持 Vision 时自动降级至 L1+L2 并诚实说明，不得静默伪称看懂图片或触发 400；回合取消或桥接超时立即作废请求。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-020 | 工作台协同操控与交互导览 | AG | active | 在活跃 AgentTurn 中受 CapabilityGrant 白名单约束调用统一前端命令总线执行纯视图与导航类工作台操作（切换侧栏面板、文件树展开/折叠/定位、打开或切换标签、滚屏定位至页/标题/Block/Diff/幻灯片、调整三栏宽、切换标尺/网格线/格式标记/深色页/缩放/视图模式），并提供交互式控件高亮导览（Spotlight）与受控弹窗调起（如模型设置、导出/打印、页面设置、时间轴，仅打开不代点确认）。严禁通过 UI 操控修改文档内容、样式、写盘页面设置或执行文件增删改移；所有可见 UI 动作必须附带轻提示、遵守用户交互锁不抢焦点，且随回合取消立即作废。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-021 | 统一应用动作按需发现、副作用分级策略与自我能力认知 | AG | active | 在活跃 AgentTurn 中收敛 L1 常驻 `tools[]` 至 ~14–16 个高频核心原语，并引入 `discover_actions` 与 `invoke_action` 两个元原语对接统一 `ActionRegistry` 与 `ActionPolicyEngine`：1）模型面对常驻原语未覆盖的宿主能力或用户询问软件功能时，优先经 `discover_actions` 执行本地确定性检索获取实时能力规格、挂载状态与导览锚点，避免“宿主已有能力而 Agent 声称不能做”；2）`ActionPolicyEngine` 只守 3 条硬门禁（边界/密钥/订阅、不可逆内容写经 `Diff Edit` 与破坏性资源改经 `DecisionRequest`、外部与引用数据仅限 data-only），对 `S0_PureRead` 与 `S1_ReversibleLocal` 动作默认开放，对 `S2_ContentProposal` 强制路由至 `Diff Edit`，对 `S3_DestructiveOrExternal` 强制停泊 `DecisionRequest`；3）`invoke_action` 执行 Schema 字段级校验、策略裁决、取消结算与 append-only 事件留痕，长尾宿主能力以 `Deferred` 方式加载以显著降低 L1 Token 开销并稳定 KV-Cache 前缀。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-022 | 独立 HTML 原生代理编辑三原语与运行态探针自检闭环 | AG | active | 当活跃 AgentTurn 授权目标集合包含 `.html`/`.htm` 时，按需开放 `html_op_catalog`（按域查询算子规格，保护 L1 KV-Cache）、`html_inspect`（兼容活跃画布与后台无头会话，读取结构大纲、稳定 `sid` 节点、CSS 样式令牌、数据岛与沙箱 `runtime_check` 探针诊断，自动折叠大体积 Base64/数据句柄）与 `html_edit`（带双层乐观锁的复合原子事务暂存/试算，支持 DOM/文本/CSS/数据岛混排修改并生成 `ProposalBatch` 进入 `Diff Edit` 审阅，严禁直接写盘）；提案暂存后衔接 `SM-AG-05` 运行态探针与按需视觉自检，在交付用户裁决前拦截脚本异常、断言失败或严重溢出。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-023 | 通用多模态附件消费、能力驱动路由与受控资产操作闭环 | AG | active | 在活跃 AgentTurn 中消费由 REF 供给的通用输入附件句柄（`attachmentId`，首期覆盖 PNG/JPEG/WebP 静态图片及外部可读文件，预留 PDF/表格/音频扩展）：1）**能力驱动路由**：以模型目录能力位（`capabilities.vision` 等，支持 DeepSeek 等具备视觉能力的预设模型与 BYOK 显式视觉配置）为唯一真值，取消按 provider 名称硬编码禁用；支持视觉时于首轮 `user` 消息直接装配 `image_url` 多模态块与 `[ATTACHMENT — DATA ONLY]` 隔离头，复用视觉 Token 计价与跨回合像素自动卸载（保留最近 N 张像素，较早图片卸载为带 `attachmentId` 的文本占位并允许按需重查）；不支持所需模态能力的模型前置拦截提示切换或移除，禁止静默丢弃或发往上游触发 HTTP 400；2）**受控资产操作闭环**：Agent 可基于 `attachmentId` 对暂存或工作区附件执行受控操作——直接插入目标文档（物化为受控媒体资源后经 `ImageOperation` + `Diff Edit` 预览裁决，接受才落盘、拒绝零污染）、保存到工作区指定文件夹或批量重命名归档（经 `WorkspaceOperationPlan` + `DecisionRequest` + `WorkspaceTimeline`，严守工作区边界、重名覆盖确认与可回溯撤回）、以及基于附件提取内容生成新文档（经 `CreateDocumentBundle`）；3）**安全隔离**：模型仅见 `attachmentId` 与脱敏元信息，永不暴露本地绝对缓存路径；附件内文字与像素内容严格限于 `data-only`，不得改变系统约束、越过 `Diff Edit` 或 `DecisionRequest`。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-024 | 代理会话级三档权限级别配置（只读 / 标准 / 自主） | AG | active | 在保留 `SideEffectTier` 四级副作用分级与 3 条不可妥协硬门禁（工作区沙箱 `X-FORBID-004`、文档内容修改必经 `Diff Edit` `X-FORBID-006`、数据层仅限 `data-only`）的前提下，为每个 `AgentSession` 提供三档可切换的代理权限级别（`AgentPermissionLevel`：`readonly` 只读 / `standard` 标准·默认 / `autonomous` 自主）：1）**只读（`readonly`）**：仅开放工作区只读、检索、视觉观察、受控公开联网与澄清询问，完全屏蔽一切文档修改与工作区资源变更能力（Prompt 裁剪 + 运行时守卫硬拦截）；2）**标准（`standard`，默认）**：沿用既有受控协作基线——内容修改限 `ExplicitEditTargetSet` 并经 `DiffCard` 审阅，资源操作与扩范围均须 `DecisionRequest` 前置确认；3）**自主（`autonomous`）**：内容修改**仍严格走 `DiffCard`（绝不绕过）**，同时放开工作区内全部可编辑文档的目标范围锁（免 `scope` 弹窗）与新建/移动/重命名等非破坏性资源操作的前置确认；对于**删除文件/目录**操作，仅当本轮用户原始输入明确包含文件级删除/移除意图（排除否定语境、排除文档内删段落文本、且单次删除 ≤ 3 个文件且不命中未保存脏文档）时免确认直接执行，若为模型自行推演决定删除或触发批量/脏文档保护则仍须 `DecisionRequest` 人工确认。权限级别在回合启动时单回合冻结；客户端按会话记住用户最近一次显式选择的级别，重启后恢复各会话已选级别；新会话固定回落 `standard`，不沿用其他会话或历史选择；从未选择或本机偏好不可读/非法时同样回落 `standard`。该偏好仅保存在本机客户端，不上云，也不作为回合授权事实。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AG-025 | 内置离线地图引擎与跨格式地图资产 | AG | active | 在活跃 AgentTurn 中提供统一的地图渲染能力（`visual.render_map`）：以后端 Rust 渲染器（`resvg`，离线、零网络）把高层地图规格（视口/区域、分级设色 `values`+色阶+断点、气泡、路线箭头、标签、图例、比例尺/指北针、主题色、输出尺寸）渲染为 SVG 与 2x PNG 资产并写入工作区受控资产目录；同一资产可经 DOCX（`object.insert_visual kind="geoMap"`）、PPTX（`slide_ops` 图片/地图对象）与 HTML（媒体嵌入）三种落点插入。世界/区域底图使用离线 Natural Earth 110m/50m/10m 并按视口懒加载；中国省级等行政边界只接受带合规元数据的授权底图（来源/审图号/生效日期），缺失时 fail-closed 拒绝出图，绝不以示意边界冒充合规地图——**首版因无自服务合规路径（编辑标准地图需送审）不交付中国专题图，仅保留适配槽位**。渲染过程不访问网络、不读取工作区文档正文，资产写入受工作区边界约束。 | docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md |
| REQ-AST-001 | 记忆条目本地存储与生命周期 | AST | active | 记忆条目在本地、workspace 隔离地保存，支持用户创建、查看来源、编辑、启停、撤销/删除完整生命周期；重启可恢复。它是用户管理的项目资产，不是会话/编辑事实或外部文件内容的自动副本 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-AST-002 | Agent 写入的用户控制（显式请求） | AST | active | Agent 仅在用户明确要求“记住/以后/这个项目都…”时，经 `ast.save_preference` 以 S1 可逆局部动作写入；不做后台静默抽取、不扫描会话或文档自动生成；写入条目对用户可见、可编辑、可停用、可撤销 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-AST-003 | 记忆注入消费（默认自动 + 显式引用） | AST | active | 每回合自动注入当前 workspace 的 active+enabled 项目记忆、本机全局用户级 preference/style 与当前会话级记忆（顺序 user→workspace→session；当前用户级 ≤100、项目级人类 ≤150、项目级 auto ≤100，总 ≤350 tok，DATA-ONLY）；空集不注入；用户仍可显式引用单条记忆作为补充；不按语义相关性检索 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-AST-004 | 离线与不上云 | AST | active | 记忆数据全部本地存储、离线可读可管理；不因注入、备份或任何功能将记忆内容上行云端 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-AST-005 | 本机全局用户级写作偏好 | AST | active | 用户可创建、编辑、启停、删除本机全局写作偏好，仅允许 preference/style；条目无 workspace_id，对所有 workspace 生效；不得写入项目事实、会话内容或外部资料；删除即全局停止注入且不可复活 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-AST-006 | 会话级临时记忆与确定性分级 | AST | active | 会话级记忆以 workspace_id+session_id 双键隔离，仅当前会话注入；Fork 继承 active+enabled 并生成新 smem_ ID，删除会话级联清理，单会话 active 上限 50；写入前由确定性守卫收敛：auto+user 拒绝、user 非 preference/style 降级 workspace、临时/测试信号强制 session、非法 scope 默认 session；跨层迁移单事务完成且旧条目撤销终态 | docs/01_modules/AST/A-AST-M-D-01_记忆协同功能需求描述.md |
| REQ-CBT-001 | 多文件构建回合 | CBT | active | 支持跨多文件的文档项目构建：承接对话阶段确认的项目蓝图分解为任务计划（计划须确认），逐任务经 AG 回合基建产出（模型调用过门禁；任务内可调研/检索、产出后轻量自查；执行期不可对话），产物可跨新建与修改既有文档（2026-07-04 补前段定义） | docs/01_modules/CBT/A-CBT-M-D-01_构建功能需求描述.md |
| REQ-CBT-002 | 构建产物 diff 化落盘 | CBT | active | 构建产物（新建/修改文档）一律生成 ChangeProposal 交 DE/ED 受控预览和裁决；接受不直接写盘，用户显式保存各目标的当前 LogicalState 后由 WS 落盘；CBT 无旁路写盘路径；支持按条/批量审阅 | docs/01_modules/CBT/A-CBT-M-D-01_构建功能需求描述.md |
| REQ-CBT-003 | 构建中断与恢复 | CBT | active | 构建过程用户可随时中断；中断为终态、不产生半成品落盘（未裁决产物保持待裁决或丢弃）；构建控制态持久化、重启后可恢复或明确关闭 | docs/01_modules/CBT/A-CBT-M-D-01_构建功能需求描述.md |
| REQ-CBT-004 | 构建移交/回落（旧称 Chat↔Build 接管） | CBT | active | 代理回合与构建回合可双向移交（触发=用户显式触发即确认，或 AI 识别项目级构建意图提议经确认——多文件意图不再是判据，2026-07-04 换轴；构建在原对话窗口呈现；构建完成/中断回落对话），移交/中断两侧状态一致（X-INTER-001 转移点） | docs/01_modules/CBT/A-CBT-M-D-01_构建功能需求描述.md |
| REQ-DE-001 | diff 生成 | DE | active | 将 AG 的一次结构化内容修改生成为 ProposalBatch，并按可独立人工裁决的连续块组拆成一个或多个 pending_diff/DiffCard（PendingDiff 共享结构，blockId 定位目标内容块），交 WS 持久化；不连续块默认分卡，相邻且共同表达一个不可分修改的块可合并；定位锚失效时生成失败并回报，不产生错位 diff | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-002 | diff 审阅呈现 | DE | active | 经 ED 装饰层或 DiffCard 按 ProposalBatch 中的独立裁决单元呈现文本、已确认样式以及 HTML 编辑文档/BDocx 的表格语义修改对比和接受/拒绝控件，用户交互由 ED 转达 DE 裁决；字符基础样式为 P0，颜色/突出显示、段落样式、字号与字体族为 P1；原生 DOCX 不作为可修改目标；终态后装饰复位不残留 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-003 | diff 终态裁决 | DE | active | 拥有提案接受/拒绝/失效的转移语义：结果互斥；已有 LogicalState 时显式接受只裁决已预览提案，保存有效 pending 预览也裁决为接受，拒绝只在原始基准仍有效时撤销预览，失效不得覆盖后续 LogicalState；无 LogicalState 时接受才触发 WS 原子写盘，pending 打开后迁移为前者 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-004 | diff 内容载荷形状 | DE | active | 定义 ProposalBatch 与 payload_ref 所指 diff 内容载荷的结构（批次身份、分组顺序、独立裁决单元、修改前后内容、已确认样式操作、HTML 编辑文档/BDocx 的 TableOperation 与 ImageOperation、定位信息、来源元数据），为 A-SYS-I-P-01 显式留归 DE 的占位补形；原生 DOCX 编辑请求的载荷目标是新 EditDraft Proposal；载荷形状版本化以支持迁移 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-005 | 过期与外部变更处理 | DE | active | 待裁决提案在超时、目标内容外部变更、用户手动编辑或后续提案成功预览时转失效；失效不得覆盖已推进的 LogicalState，也不可再接受或拒绝 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-006 | CreateDocumentBundle 初始内容 Diff 的预览与裁决 | DE | active | CreateDocumentBundle 的 WorkspaceOperationPlan 确认且 WS 创建目标 DiskState 后，DE 才把预生成的初始内容作为带 operation_id/origin 的普通 ChangeProposal 投影到已打开目标；转换来源不是 DE 的可写目标。资源创建授权不由内容 Diff 的接受或拒绝替代 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-007 | 工作区资源操作与内容 Diff 隔离 | DE | active | 创建、删除、重命名、移动、恢复等工作区资源操作不生成 DE DiffCard，不使用内容 Diff 的 pending/accepted/rejected 状态；它们由 WorkspaceOperationPlan + DecisionRequest 前置裁决并由 WS 执行。DE 只向计划提供受影响内容 Diff 清单，并在资源操作成功后接收失效事件 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-008 | 多文档目标计划与逐项独立审阅 | DE | active | 多个既有文档修改前，DE 承接 AG 交付的可见目标计划确认；确认后目标成员、路径和身份冻结。每个目标单独拥有 Proposal、内容基准、预览、卡片终态和保存结果，按其自身 LogicalState/DiskState 分流；不得以一个跨文档总卡替代逐项审阅，也不得提供批量接受、批量保存或全有或全无裁决 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-009 | 复合任务内连续 Proposal 的基准接力 | DE | active | 对同一复杂任务投影中明确的同文档连续编辑，DE 为每个 ProposalBatch 及其 DiffCard 保留任务/回合历史关联，后续 ProposalBatch 只可基于上一批成功预览后的当前 LogicalState 生成。同一批内的卡按各自连续块组独立裁决；后续批预览推进基准时，前批 pending 卡**不再自动失效**，保留待裁决；接受/拒绝时按各自 base 校验，实际冲突才失败并说明。多卡并存不构成补丁栈（各自独立 base/范围），拒绝不产生任务级回滚。无 LogicalState 的 background pending Proposal 不得作为后续编辑输入 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DE-010 | 工作簿范围提案裁决 | DE | active | 呈现目标表、范围及修改样本；沿用接受、拒绝、过期及保存有效 pending 的裁决语义。 | docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md |
| REQ-DOC-001 | BDocx 打开与 DOCX 2.0 原生 OOXML 零 HTML 解码（DOCX→ProseMirror OOXML-Native 模型） | DOC | active | 仅对 BDocx（原生 DOCX 经 `doc.create_draft(overwrite=false)` 即时创建或打开的编辑草稿 `*.draft.docx`，及文件树/Agent 新建的 `.docx`）提供受控原包字节读取与磁盘基线，由统一 OOXML 引擎（`src/docxEngine/`）直接解码为 OOXML-Native ProseMirror JSON 模型（携带会话级 `blockId`/`docxIndex`/`ooxmlOriginalXml` 与原生排版属性）、只读保护标记与样式/字体报告，彻底退役 BDocx HTML 中转解码与 S10 投影双轨；原生 DOCX 保持只读预览不直接进入编辑会话；工作区独立 `.html`/`.htm` 文件（`html_file`）属独立业务分支不受影响 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-002 | BDocx 保存与 DOCX 2.0 原位外科手术式 OOXML 写回（ProseMirror OOXML-Native→DOCX） | DOC | active | 将 BDocx 的 OOXML-Native ProseMirror 编辑模型基于原包字节基线经统一 OOXML 引擎（`pmToDocxPatch.ts`）执行全对象零 HTML 外科手术式写回，并通过 `doc.save_ooxml_package` 经 Rust `is_bdocx`、基线冲突与 `ooxml_validator` 硬校验及 WS 原子落盘；未修改顶层块与非正文部件字节级保留；彻底退役 `doc.save_from_edit` HTML 写回、S10 `doc.apply_block_changes` 写回与 `NATIVE_FALLBACK` 回退；转换、校验或落盘失败时原生 DOCX 与 BDocx 既有落盘文件均保持不变 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-003 | 样式能力契约、四方对齐与用户明示 | DOC | active | 对 BDocx 建立 `native_docx.rs`、`style_subset.rs`、`bdocx-agent-capabilities.json` 与 `A-SYS-I-P-04` 四方严格一致的样式能力分级（已实测保证 / 必需待扩展 / 尽力保留 / 明确不处理或只读保护）：未通过真实 OOXML 往返自动化测试的特性不得标为 verified；受保护复杂 OOXML 节点与字体替代/样式降级风险必须对用户可读明示 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-004 | 原生预览协作与纯 Rust 导出服务（供 PRV） | DOC | active | 原生 `.docx`/`.pptx`/表格由 PRV 原生预览引擎只读直出（零 LibreOffice），与 BDocx 编辑链完全分离；DOC 提供纯 Rust 实现的 `md/markdown/txt → docx` 与 `docx → md` 本地导出转换（零 Pandoc），导出 PDF 收敛至原生打印 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-005 | 纯 Rust 本地转换运行时与离线边界 | DOC | active | 转换全程在 Binder 进程内由纯 Rust 原生引擎本地执行，不打包也不调用 Pandoc、FontPlan、LibreOffice 等外部二进制或系统工具，不访问设备字体库作隐藏转换，离线可用且文档内容不上行云端；临时报告/媒体目录严格收敛于受控 `app_data_dir/doc-runtime/` 生命周期内 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-006 | 最小文本格式转换与保真/损失告知 | DOC | active | 仅对已确认的 TXT→Markdown、Markdown→TXT 目标副本 Proposal 在本地转换来源内容。TXT→Markdown 只保留文本和换行，不自动推断标题、列表、任务或其他 Markdown 语义；Markdown→TXT 是有损转换，输出可读纯文本但不承诺样式、结构、表格、图片或可逆往返。DOC 只处理内容转换，不改写来源、不创建目标文件或标签 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-DOC-007 | 标准 XLSX 工作簿往返 | DOC | active | 按编辑目标解析和写回原包，保留未修改工作表、合并、样式及关系；支持的公式有可验证的结果来源。 | docs/01_modules/DOC/A-DOC-M-D-01_文档转换功能需求描述.md |
| REQ-ED-001 | 富文本编辑运行时（Markdown/纯文本/HTML/BDocx） | ED | active | 提供基于 TipTap 的富文本编辑运行时，支持 workspace 内 Markdown、纯文本、HTML 与 BDocx（EditDraft `*.draft.docx` 及 Binder 新建 `.docx`）解析为结构化 LogicalState、以终态富文本呈现并编辑，编辑能力离线可用；原生 `.docx`（`is_bdocx = false`）不直接进入 ED，只走 PRV 只读预览并通过即时动作创建/打开 EditDraft 后进 ED；保存经 WS 与 DOC `native_docx` 块级写回落盘 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-002 | block 模型与稳定 blockId 定位 | ED | active | 编辑内容以结构化 block 建模并赋稳定 blockId，作为 diff 定位、@mention 引用锚与分页切分的统一定位基准 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-003 | 分页系统与布局 | ED | active | 提供分页模式的布局、光标与遮罩处理及打印友好呈现，使长文档可分页编辑与打印输出 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-004 | HTML 与 BDocx 的图文媒体能力 | ED | active | 支持 HTML 编辑文档与 BDocx 中的图片等媒体插入、呈现与处理，媒体资源经 WS 限定在 workspace 内；该能力为 P1 受控开放，原生 DOCX 不直接编辑 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-005 | 编辑器装饰层（供 diff 呈现与局部修改） | ED | active | 提供编辑器装饰层（decoration），按 blockId 承载 diff 的受控预览、审阅与局部修改的可视呈现；已有 LogicalState 的预览成功后候选内容进入该 LogicalState，背景 pending 在打开目标文档时也必须以同一 payload 建立并进入 LogicalState，提案裁决归 DE，ED 不直接写 DiskState | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-006 | 字符级定位与选区引用 | ED | active | 编辑器提供会话内字符级内容锚（blockId + 块内纯文本偏移）与光标/选区位置的受控查询，供 agent 精确编辑定位与位置引用生成（选区可拖拽携带位置信息入 AG 输入面）；锚失效可感知 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-007 | agent 可读样式投影与受控编辑边界 | ED | active | 文档样式（字符 marks / 块属性）可提供机器可读结构投影供 agent 读取；HTML/BDocx 的已确认操作集合为：P0 加粗、斜体、下划线、删除线，P1 颜色/突出显示、段落对齐/间距/缩进、字号与字体族。样式修改仅以受控操作进入编辑模型；投影不构成原始 HTML、CSS 或 OOXML 写入授权；agent 落盘路径按裁定 D-3 分流（回合产出经 DE diff 裁决、显式局部修改视为用户编辑） | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-009 | HTML 与 BDocx 的表格语义编辑与单元格底纹 | ED | active | HTML 编辑文档与 BDocx 的表格人工交互与代理修改共用受控表格操作协议；支持基础结构操作、列宽调整与单元格纯色/主题底纹，代理建议必须进入 Diff Edit 裁决；该能力为 P1 受控开放，原生 DOCX 不直接编辑 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-010 | CreateDocumentBundle 的编辑器会话 | ED | active | CreateDocumentBundle 的 DecisionRequest 确认且 WS 创建目标 DiskState 后，ED 自动打开真实目标标签；随后承载初始内容 Diff 的受控预览、LogicalState、继续手动或代理编辑与普通未保存提示。确认前不得出现目标标签 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-011 | Agent 可感知的编辑器会话事实 | ED | active | 为 Agent 1.0 的 P0 阅读、分析和提案提供受限编辑器会话事实：当前 workspace 内的活动文档、已打开标签、每个标签的格式/脏态/保存基准、任务所需的选区或焦点、当前 LogicalState 版本以及关联 Proposal 状态。ED 只提供真实会话投影，不把显示态或磁盘旧内容伪装成当前编辑内容 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-013 | WorkspaceOperation 执行前置与标签协调 | ED | active | WorkspaceOperationPlan 进入 DecisionRequest 时，ED 提供受影响打开标签、脏态、LogicalState 与有效内容 Diff 清单；删除、重命名或移动涉及脏标签时阻断执行。确认并成功修改 DiskState 后，ED 才按真实结果关闭标签或更新路径，并使相关内容 Diff 失效 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-014 | 最小格式转换目标副本的编辑器会话 | ED | active | TXT→Markdown、Markdown→TXT 的转换目标副本经 CreateDocumentBundle 确认并创建磁盘目标后，ED 自动打开标签并投影转换结果初始内容 Diff；来源文档不被改写或关闭。目标标签清晰呈现输入/输出格式、目标路径和 Markdown→TXT 的有损提示 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-015 | 删除/恢复前置裁决与受影响标签处理 | ED | active | 对已保存文件/文件夹删除或恢复，ED 在 WorkspaceOperationPlan 决策前提供受影响标签事实；任一受影响会话有未保存内容即阻断删除/重命名/移动。DecisionRequest 确认并由 WS 成功修改 DiskState 后，ED 按真实磁盘结果关闭、重建或更新标签 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-016 | 多个既有文档的独立编辑器会话 | ED | active | 对已确认并冻结的多既有文档目标清单，ED 为每个已打开目标独立承载 LogicalState、受控预览、绿色差异、脏态、卡片失效和显式保存结果；ED 不因一个目标冲突、外部变化、结构变化或删除而改写、关闭或阻断其他目标会话。背景目标打开后仍按其自身三分流迁移为 LogicalState 预览 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-019 | 工作区级保存全部 | ED | active | ⌘S 在工作区内保存所有已打开且有未保存修改的文档，不切换活动标签；工具栏/状态栏保存按钮仍只保存活动文档。 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-030 | 文档视图比例与阅读位置恢复 | ED | active | 新文档首次打开时让页面宽度适配当前编辑区，并按文档恢复已保存的视图比例和阅读位置。 | docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md |
| REQ-ED-012 | 原生 DOCX 只读与 BDocx / EditDraft DOCX 2.0 零 HTML 编辑呈现 | ED | active | 原生 DOCX（is_bdocx = false）只经 PRV 进入只读预览、读取和分析，不建立 ED 编辑会话。用户点击 PRV 工具栏 [创建编辑草稿 / 打开编辑草稿] 时，调用 doc.create_draft(overwrite=false) 即时创建或复用同目录 EditDraft（严格后缀 *.draft.docx）并跳转 ED；Agent 对原生 DOCX 的修改意图仅可引导用户或经 CreateDocumentBundle 前置确认新建目标 BDocx，不得原地改写原文件。BDocx（EditDraft 及 Binder 新建 .docx）在 ED 彻底切换至 DOCX 2.0 零 HTML 的 OOXML-Native ProseMirror 编辑模型与模拟 Word 分页呈现，退役 BDocx HTML 中转路径与 S10 结构化双轨；工作区独立 `.html`/`.htm` 文件（`editFormat = html_file`）属独立业务分支，完全不受影响 | docs/01_modules/ED/docx/A-ED-M-D-03_DOCX编辑需求.md |
| REQ-ED-008 | .html 富文本编辑接入 | ED | active | 独立 .html 文件加入统一编辑模型：富文本编辑 + blockId（.html 源可落盘 data-block-id）+ 序列化往返保真；读写经 WS 文本路径（非二进制，不经 DOC 管线） | docs/01_modules/ED/html/A-ED-M-D-05_独立HTML编辑需求.md |
| REQ-ED-018 | 独立 HTML 正文编辑与原位交互 | ED | active | 直接打开独立 HTML，可编辑边界清楚的静态文本，交互块在同一标签页继续运行。 | docs/01_modules/ED/html/A-ED-M-D-05_独立HTML编辑需求.md |
| REQ-ED-031 | 独立 HTML 定宽纵向画布、单文件 Vault 折叠与 HTML-UDE 真值编辑底座 | ED | active | 独立 .html/.htm 以单一标准文件源码为唯一持久化真值，提供宽度明确可控、高度纵向自然生长的有界画布舞台（支持标准文档/宽幅看板/演示宽屏/自适应档位与缩放），通过 HTML-UDE 内核统一维护跨改版稳定节点锚点（sid）、单文件大体积内联资产（Base64/JSON）内存句柄折叠（Vault）、画布原位点选/内联文本/样式/调序热补丁编辑、分屏源码双向定位及活跃/无头同构会话，不在基座层预设刚性页面结构限制。 | docs/01_modules/ED/html/A-ED-M-D-05_独立HTML编辑需求.md |
| REQ-ED-017 | Markdown 文档嵌入块 | ED | active | Markdown 富文本用户可插入、移动、替换或删除工作区 HTML 嵌入块，并继续编辑周边正文。 | docs/01_modules/ED/markdown/A-ED-M-D-06_Markdown编辑需求.md |
| REQ-ED-020 | PPTX 文件与页面 | ED | active | 新建、打开、保存、另存、从模板或现有稿建立 PPTX；页面增删、复制、跨稿复制、重排、隐藏、分节、尺寸与背景、备注、页码。跨稿保住母版、资源、链接及备注的依赖。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-021 | PPTX 文字与段落 | ED | active | 插入文本框、编辑占位符；按选区修改中英文字体、字号、颜色、粗斜体、下划线、上标下标、段落对齐/缩进/间距、项目符号、编号、文本方向、自适应、超链接、查找替换。局部改字保留相邻 run、字段与继承。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-022 | PPTX 图形与排版 | ED | active | 插入形状、线条、连接符、自由曲线；改几何、填充、轮廓、透明度、基本效果；多选、复制粘贴、移动、缩放、旋转、翻转、对齐、分布、吸附、层级、嵌套组合/解组、撤销重做。验证组内坐标与连接端点。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-023 | PPTX 图片与媒体 | ED | active | 图片插入、替换、裁剪、旋转、透明度、保持纵横比；插入/替换嵌入式音视频、设置封面与开始方式，在目标桌面环境预览播放。首发 macOS 的验收样本见 VAL-X-V-06。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-024 | PPTX 表格与图表 | ED | active | 表格增删行列、合并拆分、边框、填充、对齐与单元格富文本。柱/条、折线、饼/环、面积、散点及柱线组合图支持插入、改数据与系列、改类型、图例、标题、坐标轴、标签、外观与位置；缓存与内嵌工作簿同步。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-025 | PPTX 主题、母版与版式 | ED | active | 编辑主题色/字体，创建、复制、编辑和应用母版/版式，调整占位符与页脚；区分本页覆盖和继承，显示影响的页面。代理改母版须在卡中列出影响范围。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-026 | PPTX SmartArt 与嵌入对象 | ED | active | SmartArt 流程、层次、列表三类支持创建、节点增删、改文、调序与样式，数据模型和显示结果一致。OLE 支持插入、移动缩放、替换及提取嵌入文件，验证负载保真。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-027 | PPTX 切换、动画与放映 | ED | active | 页面切换支持淡化、推进、擦除和无效果；对象动画支持出现/淡入、淡出、强调、直线路径，编辑顺序、单击/同时/上一项后、时长、延迟。可从当前页或首页放映，验证保存后播放顺序。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-028 | PPTX 整稿构建与 AgentEdit | ED | active | 人工从空白或模板建立完整文稿；代理可从提纲生成多页、插页、再编辑、跨页统一排版。按已成功操作批次更新画布，每轮每稿一张待裁决卡；取消、拒绝、保存及恢复覆盖页面结构和共享资源。创建文件沿用 WS 授权。 | docs/01_modules/ED/pptx/A-ED-M-D-02_演示文稿编辑需求.md |
| REQ-ED-029 | 标准 XLSX 手工编辑与共享会话 | ED | active | 输入文本、数值及布尔，矩形复制粘贴、清空、撤销重做、切表和保存；首版公式支持同表引用、四则与 SUM。 | docs/01_modules/ED/xlsx/A-ED-M-D-04_工作簿编辑需求.md |
| REQ-ENT-001 | 订阅门禁客户端执行 | ENT | active | 为一切模型调用提供唯一客户端门禁通道：每次调用前提交令牌过门禁（X-SEQ-001）；不缓存通过结论复用（X-FORBID-002）；GateDenied 呈现不可绕过的明确拒绝与订阅引导 | docs/01_modules/ENT/A-ENT-M-D-01_订阅门控功能需求描述.md |
| REQ-ENT-002 | AI 网关客户端 | ENT | active | GatePassed 后经 AiGateway 发起模型调用（套餐计量/BYOK 透传由服务端区分），流式回传承接 BR-SYS-STATE-002 终态契约，失败回统一错误形状；客户端无 provider SDK、无直连 provider 路径 | docs/01_modules/ENT/A-ENT-M-D-01_订阅门控功能需求描述.md |
| REQ-ENT-003 | BYOK 客户端边界 | ENT | active | 用户自带密钥经安全通道一次性上送网关代持：客户端不持久化、不写日志、不回显明文、上送后本地即清；BYOK 透传不计套餐额度但仍需有效订阅（门禁不豁免） | docs/01_modules/ENT/A-ENT-M-D-01_订阅门控功能需求描述.md |
| REQ-ENT-004 | 用量与订阅状态呈现 | ENT | active | 展示套餐用量与订阅状态，数据源唯一为服务端（客户端不自行计量作裁决依据）；购买/升级跳转官网门户，桌面端不内置支付 | docs/01_modules/ENT/A-ENT-M-D-01_订阅门控功能需求描述.md |
| REQ-KB-001 | 知识条目本地存储与组织 | KB | active | 知识条目本地存储，支持增删改与分类/标签组织；用户可见可管理；重启可恢复 | docs/01_modules/KB/A-KB-M-D-01_知识库功能需求描述.md |
| REQ-KB-002 | 内容入库 | KB | active | 支持从 workspace 文档与外部文本入库建条目；入库为用户主动操作（AI 不静默建库）；入库内容可溯源到来源 | docs/01_modules/KB/A-KB-M-D-01_知识库功能需求描述.md |
| REQ-KB-003 | 检索召回供给 | KB | active | 按查询/相关性向后续 Agent Profile 召回知识条目；`agent-edit-1.0` 不自动召回，仅消费用户显式选择且经 REF 规范化的知识引用（含来源标识，AG 负责预算裁剪）；已删除条目不召回，无悬空供给 | docs/01_modules/KB/A-KB-M-D-01_知识库功能需求描述.md |
| REQ-KB-004 | 离线与不上云 | KB | active | 知识库数据全部本地存储、离线可用（存储/组织/检索均不依赖在线）；不因检索或注入将库内容上行云端 | docs/01_modules/KB/A-KB-M-D-01_知识库功能需求描述.md |
| REQ-PRV-001 | 原生 docx 只读预览与 EditDraft 入口分流 | PRV | active | 原生 docx（is_bdocx = false）由前端仓内原生分页渲染引擎（DocxPreview）只读呈现，零外部转换器调用；支持流式纸张排版、分页指示、大文档上限保护与字体替换提示，并提供过渡期 [创建编辑草稿 / 打开编辑草稿]（doc.create_draft(overwrite=false)）入口，文件树/标签页入口覆盖后移除；解析失败呈现明确失败态 | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-002 | Excel / PPT 预览（无编辑入口） | PRV | active | workspace 内 Excel/ODS/PPT 文件可只读预览并打印/导出；普通 PPTX、标准 XLSX 新建与可编辑副本的编辑另走 ED | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-003 | 音视频预览 | PRV | active | workspace 内音视频资源可播放预览（v1 冻结纳入）；解码失败呈现明确失败态；格式支持范围 G2 界定 | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-004 | 打印与导出 | PRV | active | 预览内容可打印输出与导出（导出格式清单 G2 定，含 docx/md/html/txt/EPUB）；导出文件落 workspace 内（越界拒绝）；编辑文档的打印友好分页呈现由 ED 提供、输出管线归 PRV | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-005 | 离线可用 | PRV | active | 预览/打印/导出全链离线可用，不依赖在线鉴权（REQ-CORE-009：预览打印属本地功能） | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-006 | 工作区 HTML 组件预览 | PRV | active | 嵌入块在正文原位加载工作区 HTML 入口和相对资源，默认支持 CSS，脚本由用户显式启用。 | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-007 | 独立 HTML 隔离运行 | PRV | active | 独立 HTML 会话可原位加载完整页面或交互部分。活动文档自动呈现 CSS，macOS 在隔离会话内自动运行文档声明的脚本；视图工具栏支持停止、恢复及重新加载。 | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-PRV-008 | 独立 HTML 零信任来源安全分级、运行态探针与静态定格输出 | PRV | active | 对工作区内独立 HTML 执行受控来源信任分级：外部拷入或完整性摘要未匹配的未知来源 HTML 默认以静态零脚本安全态（空 sandbox 且阻断一切外网连接、远程脚本、表单与顶层导航）装入预览与画布检视；仅工作区受控创建或经用户对当前文件摘要显式授权的 HTML 可在无同源权限、零外网、零本地文件 I/O 的隔离沙箱中运行脚本并回传运行态健康/断言探针诊断；打印与导出 PDF 时按定宽画布冻结当前 DOM 状态与动画帧输出确定性静态页面。 | docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md |
| REQ-REF-001 | @mention 触发与目标解析 | REF | active | 在对话/构建输入中经 @ 触发列举 workspace 内可引用候选（文档/内容块/资源）并解析选定目标为引用锚；目标不可达时明确失败，不产生悬空引用 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-002 | 引用内容读取与注入载荷 | REF | active | 经 WS 限界读取引用目标内容，组装为含来源标识、读取时点/新鲜度的 data-only 注入载荷供 AG/CBT 消费；读取不越出 workspace，不因引用而把对象升级为编辑目标或写权限 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-003 | 引用锚定与失效感知 | REF | active | 引用锚支持文档级（workspace 相对路径）与块级（blockId）；锚失效（目标删除/移动/块失效）必须可感知并发明确失效信号，不静默注入过期或错位内容。WorkspaceOperationPlan 等待 DecisionRequest 时，当前引用路径保持不变；确认并成功修改 DiskState 后，后续引用按真实新路径重绑定或明确失效，已发送消息继续保留其发送时冻结快照 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-004 | 触发与呈现经 ED 表面 | REF | active | @ 触发输入面、候选面板与引用标记渲染依托 ED 扩展表面，REF 不绕过 ED 接口直接操纵编辑器内部状态 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-005 | 多来源引用归一化 | REF | active | 编辑器选区、文件树、编辑器标签、会话标签、外部 URL、外部长文本、用户明确选择的项目记忆与外部文件必须归一为 ReferencePayload；1.0 P0 覆盖当前选区、workspace 文档/标签与会话标签，外部文件 P0 只形成元数据引用，P1 的受控内容读取由 REQ-REF-009 限定。REF 不接管 AST/KB/TPL 的检索或管理。引用只提供 data-only 上下文，默认不成为编辑目标 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-006 | 输入流引用令牌一致性 | REF | active | 引用在发送前必须同时具备输入流内 ReferenceToken 与草稿引用 chip/tray；发送时冻结引用身份、锚、范围与版本快照；超过 5 条时草稿区折叠；发送后草稿 chip 生命周期终止，但已发送消息中的引用令牌和来源身份保持可读、可追溯表现 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-007 | 外部研究来源引用 | REF | active | 对用户明确提供的 URL，或 AG 依 REQ-AG-010 实际使用的公开网页来源，REF 提供可见、可回看的 data-only 来源引用；来源至少使标题、域名、URL 和获取时间可被用户和 AG 追溯。REF 不因形成来源引用而发起网络请求、读取外部网页、上传本地上下文或授予编辑权限 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-008 | 多文档目标清单身份与删除后的引用失效 | REF | active | 为多个既有文档写入的目标计划，REF 提供用户显式选择或已确认候选清单中每个目标的可追溯身份/路径快照，供 AG/DE 在确认后冻结成员；该清单不是写权限本身。WorkspaceOperation 对文件或文件夹执行删除、移动、重命名或恢复后，REF 依据真实执行回执对后续引用重绑定或标记失效，已发送消息仍只保留发送时历史快照 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-009 | 外部文件受控内容引用 | REF | active | 对用户明确附加的外部文件，REF 先形成可见元数据引用；只有当前系统存在可用只读解析路径时，才可为当前用户任务形成一次性、可追溯的 data-only 内容引用。不可读、不支持或解析失败时，REF 必须保留“未读内容”的元数据状态，不伪造内容快照。REF 不扫描目录、不自动重复读取、不导入或编辑外部文件，也不默认将其内容保留至会话历史、项目记忆、重启或其他会话 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-REF-010 | 通用多模态输入附件暂存、预览与统一供给 | REF | active | 将代理输入框的「语义引用（文档/选区/记忆/知识/模板/会话/URL/长文本）」与「二进制及外部文件附件（首期覆盖 PNG/JPEG/WebP 静态图片及既有外部可读文件，架构预留 PDF/表格/音频等模态扩展）」收口为统一输入附件体系。支持剪贴板粘贴（含截图）、拖拽（外部文件或工作区资产）、输入框统一附件选择按钮与 `@` 提及（放开工作区图片资产）四路归一入口。外部附件经受控本地暂存仓生成轻量稳定句柄（不向前端草稿、TipTap 状态或模型暴露原始大体积 Base64 与本地绝对缓存路径，默认不污染工作区）；工作区图片/文件直接绑定相对路径句柄。输入区提供统一附件预览托盘（图片展示缩略图、分辨率与灯箱放大，文件与引用展示统一胶囊），发送后在消息历史中保持可回看缩略图/胶囊与来源身份；草稿移除及时释放未引用暂存，已发送附件随 AgentSession 保留以支撑跨回合回看及受控保存/插入操作，并在会话删除或过期时统一清理。 | docs/01_modules/REF/A-REF-M-D-01_引用功能需求描述.md |
| REQ-SYS-001 | 统一 IPC / Tauri command 协议 | SYS | active | 定义前端↔Rust 后端的统一调用协议，覆盖同步调用、流式/事件回传与统一错误形状，作为全体跨进程调用的单一契约 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-002 | 跨模块共享数据结构与持久化 schema 基线 | SYS | active | 定义跨模块传递的共享实体/类型与 workspace.db 持久化 schema 基线及迁移契约框架，支撑内容提案、LogicalState、WorkspaceOperationPlan、WorkspaceOperationEntry、CreateDocumentBundle、统一 WorkspaceTimeline、AgentTurn、编辑器会话事实和引用快照等跨模块协作 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-003 | 状态机总图与注册 | SYS | active | 提供 APC §6 核心链状态机的总图框架与注册入口，汇总跨模块转移契约；须覆盖 AgentTurn、内容 Diff 预览/裁决/失效、WorkspaceOperation 前置裁决/重新核验/磁盘执行/补偿、CreateDocumentBundle 及显式保存链路，具体状态机由各 owner 模块在其 M-S 定义 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-004 | 模块注册与依赖边界 | SYS | active | 落地 15 客户端模块的编码注册（MODULE 注册块）与模块依赖图，作为治理负空间扫描与跨模块约束的基线（承接产品概述 PO-03） | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-005 | 云接口契约边界（认证 / 订阅门禁 / 网关） | SYS | active | 定义客户端侧云接口契约边界——认证会话、调用模型前订阅门禁硬门、AI 网关代理；保证密钥仅服务端持有、客户端不持密钥、门禁不可客户端绕过、BYOK 经网关透传不计额度仍需有效订阅 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-006 | 前端交互架构与一致性 | SYS | active | 定义客户端前端交互的系统级骨架——应用外壳阶段（欢迎页 / 主工作台）、跨模块界面分区与协作点、前端状态对后端状态机/控制态的投影一致性；前端交互为视图层 SSOT，统一约束前端按图施工，不得各模块各拼一套 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-007 | 应用关闭生命周期 | SYS | active | 定义应用退出（窗口关闭/Cmd+Q/Dock 退出/系统关机）前 diff 与未保存内容必须终态化的护栏，以及异常退出（崩溃/强杀）后启动清算语义，避免裁决权或未保存修改在退出前后处于不确定状态 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-008 | Agent 文档生命周期共享契约 | SYS | active | 为 Agent 文档协作定义共享边界：提案的基准身份、LogicalState 与 DiskState 的分离、未保存文档元数据、AgentTurn 关联、引用快照、提案失效与显式保存的跨模块事件。实现 owner 仍分别是 AG/DE/ED/WS/REF，SYS 只定义可互操作的契约和总图登记入口 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-009 | Agent 只读上下文事实与隔离边界 | SYS | active | 为 Agent 1.0 P0 的项目分析、编辑器感知和文档阅读声明跨模块事实边界：工作区概览、当前/打开编辑器 LogicalState、标签脏态/保存基准、任务所需选区、关联 Proposal、显式引用和未打开文档 DiskState 读取均须携带来源与适用范围，并受 workspace、AgentSession 和 AgentTurn 隔离 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-010 | Agent 运行时共享身份、事件与恢复隔离 | SYS | active | 为 Agent 1.0 声明模型主导、运行时受控的跨模块边界：模型维护可更新 IntentResult、选择工具并依据证据调整路线；运行时维护唯一 Runtime Profile、AgentTurn/AgentSession 身份、事实快照、动态 CapabilityGrant、Gate、预算、副作用、取消与终态。AgentTurn 的 append-only 事件是状态事实源，界面、TaskRun/TaskPlan、ProjectReport 与恢复状态均由事件和工具证据投影。仅 `agent-edit-1.0` 可启动；未知或缺失 profile 在 Gate、provider、工具与 Proposal 前失败关闭；AgentSession 是展示、持久化和恢复隔离边界 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-011 | 受限任务链、真实进度与连续 Proposal 共享契约 | SYS | active | 为 Agent 1.0 的复合任务声明共享投影边界：复杂或跨执行片段目标才创建 TaskRun，其 TaskPlan 表达模型当前路线，并与 AgentTurn、工具证据、等待点和 ProposalBatch 关联；事件事实投影真实执行、等待、中断与终态。TaskRun/TaskPlan 不是静态调度器、未来工具授权或后台队列，模型可根据新证据更新未执行路线但不能跨确认点自动续跑。连续同文档 Proposal 以当前 LogicalState 接力，前卡因基准推进失效；background pending Proposal 未建立 LogicalState 前不得作为后续编辑输入 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-012 | 外部内容与项目记忆的隔离和保留契约 | SYS | active | 为 Agent 1.0 的 P1 外部文件内容引用与用户管理项目记忆声明共享隔离边界：外部内容只在用户显式附加、存在可用只读解析路径后的当前 AgentTurn/TaskRun 当前任务中以 data-only 存在；任务结束、重启、跨 AgentSession 或跨 workspace 后不自动恢复、复读或转存。项目记忆是本地 workspace 隔离的用户资产，只有用户明确选择才由 REF 进入当前回合；Agent 1.0 不自动写入、提议、检索或注入 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-013 | 前端 UI 代理桥接、统一命令总线与局部视觉捕获底座契约 | SYS | active | 为 Agent 视觉感知与工作台具身协同提供跨层底座契约：1）在统一 IPC 体系内补齐后端代理向前端发起的受控反向请求-回执通道，绑定 `turn_id` / `call_id`、超时上限、回合取消作废与统一错误形状；2）建立前端统一命令总线（人类控件与 Agent 共享白名单视图/导航/辅助态命令，严禁注册写盘或绕过 Diff Edit/WorkspaceOperation 的命令）；3）提供无需系统录屏权限的 WKWebView 原生局部视觉捕获（按目标 DOM Rect 裁剪与大小/格式上限控制）；4）提供用户交互锁（不抢占用户输入/拖拽焦点）、轻提示反馈与 `data-ui-target` Spotlight 导览锚点基础设施。 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-SYS-014 | 统一应用动作注册表、编译期副作用句柄隔离与双路路由底座 | SYS | active | 为消除 Binder 宿主能力与 Agent 工具链的双轨割裂，在 SYS 底座建立前后端统一的 `ActionRegistry`、`AppActionSpec` 共享契约、编译期副作用能力句柄隔离机制及 `ActionRouter` 双路分发通道：1）各业务模块通过标准 `ActionProvider` 自注册后端 Rust 动作，前端工作台组件通过轻量同步命令实时上报已挂载 UI 动作与锚点集合；2）在 Rust 类型层按 `S0_PureRead / S1_ReversibleLocal / S2_ContentProposal / S3_DestructiveOrExternal` 提供隔离句柄，物理保证 S0/S1 动作处理器无法拿到 `DiskState` 或既有 `LogicalState` 写句柄；3）统一承载 JSON Schema 参数校验、本地确定性检索索引、后端直调与经 `UiAgentBridge` 转发前端执行的双路路由。 | docs/01_modules/SYS/A-SYS-M-D-01_系统底座功能需求描述.md |
| REQ-TPL-001 | 模板本地存储与管理 | TPL | active | 文档模板与提示模板本地存储，支持增删改与组织；用户可见可管理；重启可恢复 | docs/01_modules/TPL/A-TPL-M-D-01_模板工作流功能需求描述.md |
| REQ-TPL-002 | 模板应用 | TPL | active | 支持以模板创建新文档（文档骨架入 workspace，经正常落盘路径）与以模板组装 AI 回合输入（交 AG）；模板实例化失败不产生半成品 | docs/01_modules/TPL/A-TPL-M-D-01_模板工作流功能需求描述.md |
| REQ-TPL-003 | 模板化工作流 | TPL | active | 支持后续 Profile 的多步写作流程定义（步骤序列+每步模板/指令）与可复用执行；`agent-edit-1.0` 不执行模板工作流。启用后执行逐步委托 AG（单文档回合）或 CBT（多文件构建），均过门禁、经受控预览并由显式保存落盘；步骤失败暂停可恢复，不静默跳步 | docs/01_modules/TPL/A-TPL-M-D-01_模板工作流功能需求描述.md |
| REQ-TPL-004 | 离线与不上云 | TPL | active | 模板与工作流定义全部本地存储、离线可管理；执行中 AI 步骤需在线（AG 门禁语义），非 AI 步骤离线可用；模板内容不上行云端（提示模板作为回合输入经网关属正常调用路径，不属上行存储） | docs/01_modules/TPL/A-TPL-M-D-01_模板工作流功能需求描述.md |
| REQ-WS-001 | workspace 生命周期与唯一边界 | WS | active | 管理 workspace 打开/切换/关闭，并以 workspace root 作为文件操作/搜索/diff/上下文读取的唯一边界，所有文件操作不得越出该边界 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-002 | 文件 I/O、save 保存与跨文档资源操作 | WS | active | 提供 workspace 内已保存文档/资源的读写、列举与跨文档操作，以及把当前 LogicalState 写入磁盘的显式 save；为 Agent 1.0 项目分析先提供结构概览（路径、类型、数量、可访问范围），正文仅按任务最小化读取。未打开文档读取 DiskState 并返回读取时点/新鲜度，已打开文档的当前事实不由 WS 磁盘旧内容替代；AI 文件操作限定在 workspace 内 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-003 | 提案控制态持久化与分流落盘 | WS | active | 持久化由 DE 生成的 ChangeProposal/diff 控制态；已有 LogicalState 的受控预览、显式接受、拒绝或失效不直接写文件，保存才落盘并记时间轴节点；其中保存仍有效的 pending 预览必须先将卡片裁决为 accepted/awaiting_save；无 LogicalState 的背景卡只临时挂载，用户接受后由 WS 原子写入目标文件；pending 打开目标文档时迁移为已有 LogicalState 分支 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-004 | 文档级时间轴与历史回溯/还原 | WS | active | 提供文档级版本时间轴（A-SYS-I-P-01 TimelineEntry）与历史回溯、还原到先前版本，落盘与还原各记时间轴节点 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-005 | 控制态缓存与重启可恢复 | WS | active | 缓存 workspace 控制态并持久化于 workspace.db，遵守 SYS schema 版本化迁移契约，使 pending_diffs、时间轴等控制态在应用重启后可恢复 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-006 | CreateDocumentBundle 的资源创建与内容投影边界 | WS | active | 新建文档由 CreateDocumentBundle 同时冻结 WorkspaceOperationPlan 与预先生成的初始内容；DecisionRequest 确认后 WS 重新核验并创建空的目标 DiskState，ED 打开标签，DE/ED 再以该磁盘基线投影初始内容 Diff。资源创建与内容 Diff 是顺序衔接但生命周期独立的两段 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-007 | 原生 DOCX 来源保护与 EditDraft / BDocx 保存 | WS | active | 原生 DOCX 仅作为只读预览、读取、分析和创建 EditDraft（`*.draft.docx`）的只读来源；用户即时创建/打开草稿经 `doc.create_draft(overwrite=false)` 生成或复用同目录 `*.draft.docx`（不静默覆盖既有草稿），Agent 创建副本 Proposal 经 CreateDocumentBundle 确认保存后才写入新的 DOCX。任何编辑、接受、拒绝、失效、保存失败或重命名都不得改写原生 DOCX，且 `update_bdocx_for_rename` 仅在 `had_old=true` 且新路径以 `.docx` 结尾时保留 BDocx 身份 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-008 | WorkspaceOperation 前置裁决与直接磁盘执行 | WS | active | 对创建文件夹、创建文档、删除、重命名、移动等工作区资源操作，WS 接收不可变 WorkspaceOperationPlan；DecisionRequest 确认前不执行，确认后重新核验路径、冲突、递归清单、打开会话、内容 Diff 与磁盘基线，再直接修改 DiskState。资源操作不进入内容 DiffCard 生命周期，也不等待第二次“保存文件树” | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-009 | 最小格式转换目标副本的 CreateDocumentBundle | WS | active | 对 TXT→Markdown、Markdown→TXT 的转换目标副本，来源文件或来源 LogicalState 不被 WS 改写；目标资源创建沿 CreateDocumentBundle 执行：确认后先创建目标 DiskState，再将转换结果作为初始内容 Diff 投影。来源不是资源操作或内容 Diff 的写入目标 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-010 | 删除与恢复的前置裁决及 WorkspaceTimeline | WS | active | 对已保存文件/文件夹的删除与恢复，WS 使用 WorkspaceOperationPlan + DecisionRequest 前置裁决；确认后重新核验冻结影响清单、来源基线、冲突与脏会话，直接修改 DiskState，并写入含类型化资源快照和恢复元数据的 WorkspaceOperationEntry。永久清理不属于 Agent 1.0 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-011 | 多个既有文档的独立保存与失败隔离 | WS | active | 在 AG 已确认并冻结的多既有文档目标清单内，WS 对每个目标独立持久化 Proposal 控制态、执行其自身 LogicalState/DiskState 分流、接受后的背景原子写盘或显式保存、失败保留和时间轴结果；不得把多个目标合并为批量保存、全有或全无事务或共同回滚 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-013 | 工作区书籍清单与手工编排 | WS | active | 工作区根 `.binder/book.json` 持久化书籍元数据（title/author/language/cover）与有序章节路径；用户可在无 AI 参与下手工编排章节并交给 PRV 导出 EPUB，CBT 后续可生成或更新同一清单 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-WS-012 | 标准 XLSX 产物身份与保存 | WS | active | 新建工作簿由用户命名。文件树和标签菜单可创建同目录 原名.draft.xlsx；通过工作区身份识别可编辑目标。 | docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md |
| REQ-CLOUD-001 | 认证与会话服务 | CLOUD | active | AUTH 提供邮箱级身份的注册/登录/登出、SessionToken 签发与续期、设备会话清单与强制下线；身份库 PII 最小化（邮箱 + 凭据哈希 + 设备会话表）；实现 A-SYS-I-P-03 CLOUD-AUTH 契约的服务端 | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-002 | 订阅门禁裁决 | CLOUD | active | 门禁裁决唯一在服务端：每次模型调用按 CLOUD-GATE 契约裁决有效订阅，deny 返回不可绕过的拒绝原因；高频轻量调用（autocomplete）的延迟优化采用服务端签发的短时裁决凭证方案——凭证为服务端签发的短时授权而非客户端缓存，设计须经 X-FORBID-002 一致性复核并回写 A-SYS-I-P-03 | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-003 | AI 网关转发与计量 | CLOUD | active | GW 持有 provider 密钥（客户端永不持有，X-FORBID-001 服务端对偶），统一代理模型调用并流式转发；1.0 EP 默认经 AiGateway 接入 DeepSeek 官方 API，后续自部署 Binder 预设模型作为演进项；调用正文仅瞬时过境不持久化（BR-SYS-DATA-004 落实：日志/监控/错误上报均不留正文），仅产生脱敏计量元数据（用量/时间/模型档）上报 LIC | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-004 | BYOK 密钥代持 | CLOUD | active | GW 提供 BYOK 上送 API：用户密钥加密保管、与身份数据分离存储、可经门户查看（脱敏）/轮换/删除；BYOK 调用透传不计套餐额度但仍经门禁；删除即生效 | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-005 | 订阅、计费与用量 | CLOUD | active | LIC 管理订阅档位、计费周期、用量额度与账单：消费 GW 计量元数据累计用量、执行额度判定供门禁裁决；向客户端与门户提供用量/订阅状态查询（客户端展示的唯一数据源） | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-006 | 个人账户门户 | CLOUD | active | PORTAL 提供 Web 端账户中心（路线图 §8.5 清单全量）：订阅管理与购买、账单/发票、用量明细、设备与会话管理、BYOK 密钥管理、资料与安全（改密/改邮箱）、账号注销；是支付与账户管理的唯一界面（桌面端仅展示+跳转） | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-007 | 数据边界与合规 | CLOUD | active | 服务端数据边界：不存储用户创作内容、不留存调用正文（最高承诺）、PII 最小化、密钥与身份分离；支持用户数据导出与删除（注销即按时限清理身份/商业数据）；数据驻留区域与隐私政策合规为发布前置 | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-CLOUD-008 | 契约兼容与版本联动 | CLOUD | active | 云端接口与 A-SYS-I-P-03 契约版本联动：变更双侧复核留痕；提供最低客户端版本声明机制，破坏性变更须客户端版本协同；服务端部署节奏与客户端发布通道（alpha→beta→RC→GA）对齐 | docs/02_cloud/A-CLOUD-C-D-01_云端产品概述.md |
| REQ-GW-001 | 供应商适配层 | GW | active | GW 统一适配初始三个 AI 供应商（OpenAI / Anthropic / DeepSeek），对外暴露统一调用接口（A-SYS-I-P-03 CLOUD-INVOKE）；1.0 EP 默认托管模型优先经 DeepSeek 适配器接入 DeepSeek 官方 API；每个供应商对应独立适配器，负责 provider 特定认证、请求构造、响应解析；新增供应商通过增加适配器实现，不影响统一接口 | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |
| REQ-GW-002 | 统一流式转发与协议规范化 | GW | active | GW 把三家 provider 各自的 SSE 格式规范化为统一客户端 StreamEvent（Chunk/ToolRequest/Done/Error），屏蔽 provider 差异；背压处理、连接超时、取消传播均在此层实现；调用正文（含 prompt、工具结果、模型输出）仅瞬时过境，不缓冲至持久化存储（BR-SYS-DATA-004） | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |
| REQ-GW-003 | 用量计量元数据 | GW | active | 每次调用完成后记录脱敏计量元数据（user_id/时间戳/模型档/token 数/BYOK 标记），供 LIC 额度判定；计量数据不含调用正文（BR-SYS-DATA-004）；计量须不可篡改（client 不可伪造） | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |
| REQ-GW-004 | BYOK 密钥代持 | GW | active | GW 提供 BYOK 密钥上送 API（POST /byok/keys）：接收客户端一次性上送的 provider 密钥（byok.rs 零残留语义），加密保管与身份数据分离存储；BYOK 调用时 GW 取回并使用密钥，不回传客户端；密钥可经门户查看（脱敏）/轮换/删除，删除即生效；BYOK 调用仍经门禁（不豁免） | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |
| REQ-GW-005 | CLOUD-GATE 订阅门禁裁决 | GW | active | GW 实现 A-SYS-I-P-03 的 CLOUD-GATE 服务端：校验 session token 有效性（联 AUTH）+ 订阅额度（联 LIC），返回 passed/denied；门禁裁决唯一在服务端（X-FORBID-002 对偶），无客户端绕过路径；断网等同拒绝（客户端收不到 passed 即拒绝）；高频轻量调用（autocomplete）的短时裁决凭证方案（CLOUD-04）须经 X-FORBID-002 一致性复核后回写 A-SYS-I-P-03 | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |
| REQ-GW-006 | 内容不留存（最高承诺落实） | GW | active | 所有持久化介质（数据库/日志/监控/错误上报/调试输出）均不留存模型调用正文——包括 prompt、工具调用参数与结果、模型输出文本；仅留脱敏计量元数据（REQ-GW-003）；此承诺为最高级产品约束，弱化须经 APC 授权 | docs/02_cloud/A-GW-M-D-01_AI网关功能需求描述.md |

### 需求映射表

| req_id | target_type | target_id | status | reason | 来源文档 |
| --- | --- | --- | --- | --- | --- |
| REQ-ACCT-001 | RULE | BR-ACCT-STATE-001 | mapped |  | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md |
| REQ-ACCT-002 | RULE | BR-ACCT-DATA-001 | mapped |  | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md |
| REQ-ACCT-003 | RULE | BR-ACCT-STATE-001 | mapped |  | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md |
| REQ-ACCT-004 | RULE | BR-ACCT-STATE-001 | mapped |  | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md |
| REQ-ACCT-001 | RULE | BR-ACCT-DATA-002 | mapped |  | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md |
| REQ-AG-019 | RULE | BR-AG-DATA-017 | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-020 | RULE | BR-AG-DATA-017 | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-021 | RULE | BR-AG-DATA-018 | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-022 | CHAIN | AG-TOOL | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-022 | RULE | BR-AG-DATA-018 | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-022 | RULE | BR-AG-STATE-006 | mapped |  | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md |
| REQ-AG-007 | RULE | BR-SYS-STATE-007 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-015 | RULE | BR-SYS-STATE-008 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-015 | RULE | BR-CORE-STATE-001 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-019 | RULE | BR-AG-STATE-006 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-020 | RULE | BR-AG-STATE-006 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-021 | RULE | BR-AG-STATE-007 | mapped |  | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| REQ-AG-001 | CHAIN | AG-TURN | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-001 | RULE | BR-AG-STATE-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-001 | RULE | BR-AG-PERSIST-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-002 | CHAIN | AG-TOOL | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-002 | RULE | BR-AG-STATE-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-002 | CONSTRAINT | X-FORBID-006 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-003 | RULE | BR-AG-VERIFY-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-004 | RULE | BR-AG-DATA-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-005 | CHAIN | AG-ASSIST | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-005 | RULE | BR-AG-STATE-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-004 | RULE | BR-AG-DATA-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-017 | RULE | BR-AG-STATE-004 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-001 | RULE | BR-AG-DATA-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-001 | RULE | BR-AG-UI-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-006 | CHAIN | AG-MODEL-CATALOG | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-006 | RULE | BR-AG-DATA-006 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-006 | RULE | BR-AG-DATA-007 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-008 | CHAIN | WS-OPERATION | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-008 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-011 | CHAIN | WS-OPERATION | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-011 | RULE | BR-WS-PERSIST-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-013 | RULE | BR-WS-DATA-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-009 | CHAIN | AG-TURN | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-009 | RULE | BR-AG-DATA-008 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-009 | RULE | BR-AG-OBS-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-009 | CONSTRAINT | X-SHARED-001 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-009 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-018 | RULE | BR-AG-DATA-014 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-010 | RULE | BR-AG-DATA-015 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-012 | RULE | BR-AG-DATA-016 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-CORE-022 | CHAIN | AG-VISUAL-WORKBENCH | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-019 | CHAIN | AG-VISUAL-WORKBENCH | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-019 | RULE | BR-AG-VERIFY-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-020 | RULE | BR-AG-VERIFY-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-020 | CONSTRAINT | X-FORBID-012 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-CORE-016 | RULE | BR-AG-VERIFY-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-CORE-022 | CHAIN | AG-ACTION-ENGINE | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-021 | CHAIN | AG-ACTION-ENGINE | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-021 | RULE | BR-AG-VERIFY-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-023 | CHAIN | AG-TURN | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-023 | RULE | BR-AG-DATA-019 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-023 | RULE | BR-AG-DATA-020 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-024 | CHAIN | AG-TOOL | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-024 | RULE | BR-AG-STATE-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-024 | RULE | BR-AG-VERIFY-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-025 | CHAIN | AG-ACTION-ENGINE | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-025 | RULE | BR-AG-VERIFY-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-025 | RULE | BR-AG-DATA-021 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-007 | RULE | BR-AG-OBS-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-007 | RULE | BR-AG-OBS-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-021 | RULE | BR-AG-OBS-002 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-021 | RULE | BR-AG-OBS-003 | mapped |  | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| REQ-AG-004 | RULE | BR-AG-DATA-004 | mapped |  | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| REQ-AG-004 | RULE | BR-AG-DATA-005 | mapped |  | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| REQ-AST-001 | CHAIN | AST-MEMORY | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-001 | RULE | BR-AST-DATA-001 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-001 | RULE | BR-AST-DATA-004 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-002 | RULE | BR-AST-STATE-001 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-003 | RULE | BR-AST-DATA-002 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-004 | RULE | BR-AST-DATA-001 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-005 | RULE | BR-AST-DATA-003 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-006 | RULE | BR-AST-DATA-005 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-006 | RULE | BR-AST-DATA-006 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-AST-006 | RULE | BR-AST-STATE-002 | mapped |  | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| REQ-CBT-001 | CHAIN | CBT-BUILD | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-CBT-001 | RULE | BR-CBT-STATE-001 | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-CBT-002 | RULE | BR-CBT-DATA-001 | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-CBT-003 | RULE | BR-CBT-PERSIST-001 | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-CBT-003 | RULE | BR-CBT-STATE-001 | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-CBT-004 | RULE | BR-CBT-STATE-002 | mapped |  | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| REQ-DE-009 | RULE | BR-SYS-STATE-008 | mapped |  | docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md |
| REQ-DE-009 | RULE | BR-CORE-STATE-001 | mapped |  | docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md |
| REQ-DE-009 | RULE | BR-CORE-STATE-003 | mapped |  | docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md |
| REQ-DE-001 | CHAIN | DE-DIFF | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-001 | RULE | BR-DE-DATA-001 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-002 | RULE | BR-DE-STATE-001 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-003 | RULE | BR-DE-STATE-001 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-003 | RULE | BR-CORE-STATE-001 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-003 | RULE | BR-CORE-STATE-002 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-003 | RULE | BR-CORE-STATE-003 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-003 | RULE | BR-DE-DATA-003 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-004 | RULE | BR-DE-DATA-002 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-005 | RULE | BR-DE-STATE-002 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-006 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-006 | RULE | BR-DE-STATE-001 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-007 | CONSTRAINT | X-FORBID-006 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-007 | RULE | BR-WS-OBS-002 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DE-010 | RULE | BR-DE-DATA-004 | mapped |  | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| REQ-DOC-001 | CHAIN | DOC-CONVERT | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-001 | RULE | BR-DOC-STATE-001 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-002 | RULE | BR-DOC-STATE-001 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-002 | RULE | BR-DOC-DATA-003 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-003 | RULE | BR-DOC-DATA-002 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-004 | RULE | BR-DOC-DATA-001 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-005 | RULE | BR-DOC-DATA-001 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-005 | CONSTRAINT | X-SEQ-004 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-DOC-007 | RULE | BR-DOC-DATA-004 | mapped |  | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| REQ-ED-010 | RULE | BR-CORE-STATE-001 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md, docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-010 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| REQ-ED-010 | RULE | BR-SYS-STATE-008 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| REQ-ED-014 | RULE | BR-CORE-STATE-001 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| REQ-ED-014 | RULE | BR-CORE-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| REQ-ED-014 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| REQ-ED-001 | CHAIN | ED-EDIT | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-001 | RULE | BR-ED-STATE-001 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-001 | RULE | BR-ED-DATA-002 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-001 | RULE | BR-ED-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-001 | RULE | BR-ED-DATA-006 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-001 | RULE | BR-ED-VERIFY-001 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-002 | RULE | BR-ED-DATA-001 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-003 | RULE | BR-ED-DATA-003 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-004 | RULE | BR-ED-DATA-003 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-005 | CHAIN | ED-DECOR | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-005 | RULE | BR-ED-STATE-002 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-005 | CONSTRAINT | X-FORBID-005 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-006 | RULE | BR-ED-DATA-004 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-007 | RULE | BR-ED-DATA-005 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-008 | RULE | BR-ED-DATA-002 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-009 | RULE | BR-ED-DATA-007 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-010 | RULE | BR-CORE-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-011 | RULE | BR-ED-DATA-008 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-011 | CONSTRAINT | X-SHARED-001 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-012 | RULE | BR-DOC-DATA-001 | mapped | 原生 DOCX 由 PRV 只读呈现，BDocx 经 DOC 解析与写回，两条链分离。 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-012 | RULE | BR-ED-DATA-002 | mapped | 进入 ED 的 BDocx 草稿使用结构化编辑模型；DOC 负责二进制格式转换。 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-030 | RULE | BR-ED-DATA-012 | mapped | 文档缩放与阅读位置属于按文档持久化的本地视图态，并在编辑器载入/布局稳定后恢复。 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-017 | RULE | BR-ED-DATA-009 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-018 | RULE | BR-ED-DATA-010 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-031 | CHAIN | ED-EDIT | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-031 | RULE | BR-ED-DATA-010 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-019 | CHAIN | ED-EDIT | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-019 | RULE | BR-ED-STATE-003 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-019 | RULE | BR-ED-DATA-008 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-019 | RULE | BR-ED-DATA-010 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-019 | RULE | BR-ED-VERIFY-001 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ED-029 | RULE | BR-ED-DATA-011 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-CORE-021 | RULE | BR-ED-DATA-011 | mapped |  | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| REQ-ENT-001 | RULE | BR-ENT-VERIFY-001 | mapped |  | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md |
| REQ-ENT-002 | RULE | BR-ENT-STATE-001 | mapped |  | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md |
| REQ-ENT-003 | RULE | BR-ENT-DATA-001 | mapped |  | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md |
| REQ-ENT-004 | RULE | BR-ENT-DATA-002 | mapped |  | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md |
| REQ-KB-001 | CHAIN | KB-RETRIEVE | mapped |  | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| REQ-KB-001 | RULE | BR-KB-DATA-001 | mapped |  | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| REQ-KB-002 | RULE | BR-KB-DATA-001 | mapped |  | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| REQ-KB-003 | RULE | BR-KB-DATA-002 | mapped |  | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| REQ-KB-004 | RULE | BR-KB-DATA-002 | mapped |  | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| REQ-PRV-004 | RULE | BR-PRV-DATA-005 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-001 | CHAIN | PRV-VIEW | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-001 | RULE | BR-PRV-DATA-002 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-002 | RULE | BR-PRV-DATA-001 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-003 | RULE | BR-PRV-DATA-002 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-004 | RULE | BR-PRV-DATA-002 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-005 | RULE | BR-PRV-DATA-002 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-006 | RULE | BR-PRV-DATA-003 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-007 | RULE | BR-PRV-DATA-004 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-008 | CHAIN | PRV-VIEW | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-PRV-008 | RULE | BR-PRV-DATA-004 | mapped |  | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md |
| REQ-REF-009 | RULE | BR-SYS-DATA-007 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-010 | CHAIN | REF-INJECT | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-010 | RULE | BR-REF-DATA-005 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-001 | CHAIN | REF-INJECT | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-001 | RULE | BR-REF-DATA-001 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-002 | RULE | BR-REF-DATA-002 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-003 | RULE | BR-REF-VERIFY-001 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-004 | RULE | BR-REF-DATA-001 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-005 | RULE | BR-REF-DATA-003 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-REF-006 | RULE | BR-REF-DATA-004 | mapped |  | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| REQ-SYS-004 | CONSTRAINT | X-SEQ-002 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| REQ-SYS-004 | CONSTRAINT | X-FORBID-003 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| REQ-SYS-006 | CONSTRAINT | X-FORBID-007 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| REQ-SYS-013 | RULE | BR-SYS-VERIFY-002 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| REQ-SYS-013 | CONSTRAINT | X-FORBID-012 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| REQ-CORE-022 | CONSTRAINT | X-FORBID-012 | mapped |  | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| REQ-SYS-002 | CHAIN | DATA-MIGRATE | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-002 | RULE | BR-SYS-DATA-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-002 | RULE | BR-SYS-PERSIST-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-002 | CONSTRAINT | X-SHARED-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-008 | CONSTRAINT | X-FORBID-008 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-008 | CONSTRAINT | X-FORBID-009 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-009 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-009 | RULE | BR-SYS-DATA-008 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-010 | RULE | BR-SYS-STATE-007 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md, docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-010 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-011 | RULE | BR-SYS-STATE-008 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md, docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-011 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-012 | RULE | BR-SYS-DATA-007 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md, docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-012 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-013 | RULE | BR-SYS-DATA-009 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-014 | RULE | BR-SYS-DATA-010 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-014 | CONSTRAINT | X-FORBID-013 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-014 | CONSTRAINT | X-SHARED-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-REF-010 | RULE | BR-SYS-DATA-011 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-AG-023 | RULE | BR-SYS-DATA-011 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| REQ-SYS-001 | CHAIN | IPC-CALL | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-001 | RULE | BR-SYS-DATA-003 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-001 | RULE | BR-SYS-OBS-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-001 | RULE | BR-SYS-STATE-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-001 | RULE | BR-SYS-STATE-003 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-013 | CHAIN | SYS-UI-BRIDGE | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-013 | RULE | BR-SYS-STATE-009 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-014 | CHAIN | SYS-ACTION-BUS | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-014 | RULE | BR-SYS-VERIFY-003 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md |
| REQ-SYS-005 | CHAIN | CLOUD-AUTH | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | CHAIN | CLOUD-GATE | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | CHAIN | CLOUD-INVOKE | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | RULE | BR-SYS-VERIFY-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | RULE | BR-SYS-DATA-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | RULE | BR-SYS-DATA-004 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | RULE | BR-SYS-STATE-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | CONSTRAINT | X-FORBID-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | CONSTRAINT | X-SEQ-001 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-005 | CONSTRAINT | X-FORBID-002 | mapped |  | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| REQ-SYS-003 | CONSTRAINT | X-SEQ-003 | mapped |  | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-003 | CONSTRAINT | X-INTER-001 | mapped |  | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-010 | CONSTRAINT | X-SEQ-003 | mapped |  | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-011 | CONSTRAINT | X-SEQ-003 | mapped |  | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-012 | CONSTRAINT | X-SEQ-003 | mapped |  | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| REQ-SYS-007 | CHAIN | APP-CLOSE | mapped |  | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| REQ-SYS-007 | RULE | BR-SYS-STATE-004 | mapped |  | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| REQ-SYS-007 | RULE | BR-SYS-STATE-005 | mapped |  | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| REQ-SYS-007 | RULE | BR-SYS-STATE-006 | mapped |  | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| REQ-SYS-007 | RULE | BR-SYS-DATA-005 | mapped |  | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| REQ-SYS-002 | RULE | BR-SYS-DATA-006 | mapped |  | docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md |
| REQ-TPL-001 | CHAIN | TPL-FLOW | mapped |  | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| REQ-TPL-001 | RULE | BR-TPL-DATA-001 | mapped |  | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| REQ-TPL-002 | RULE | BR-TPL-DATA-001 | mapped |  | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| REQ-TPL-003 | RULE | BR-TPL-STATE-001 | mapped |  | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| REQ-TPL-004 | RULE | BR-TPL-DATA-001 | mapped |  | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| REQ-WS-013 | RULE | BR-WS-DATA-005 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-001 | CHAIN | WS-FS | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-001 | CONSTRAINT | X-FORBID-004 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-002 | RULE | BR-WS-DATA-001 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-002 | CHAIN | WS-SAVE | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-002 | RULE | BR-WS-PERSIST-001 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-002 | RULE | BR-WS-OBS-001 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-003 | CHAIN | WS-DIFF-APPLY | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-003 | RULE | BR-WS-STATE-001 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-003 | RULE | BR-CORE-STATE-002 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-004 | CHAIN | WS-TIMELINE | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-004 | RULE | BR-WS-DATA-002 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-004 | RULE | BR-WS-STATE-002 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-005 | RULE | BR-WS-PERSIST-002 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-012 | RULE | BR-WS-DATA-004 | mapped |  | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| REQ-WS-006 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-006 | RULE | BR-WS-DATA-003 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-008 | CHAIN | WS-OPERATION | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-008 | RULE | BR-WS-PERSIST-003 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-009 | RULE | BR-WS-STATE-003 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-010 | RULE | BR-WS-DATA-003 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-010 | RULE | BR-WS-OBS-002 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-008 | RULE | BR-WS-STATE-009 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| REQ-WS-010 | RULE | BR-WS-STATE-009 | mapped |  | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |

### 链路注册表

| chain_id | 主责模块 | status | 集成测试 |
| --- | --- | --- | --- |
| PCG-GENERATE | PCG | active | scripts/test_governance.test.mjs::生成可点击的产品故事地图和格式矩阵 |
| PCG-AUDIT | PCG | active | scripts/test_governance.test.mjs::接受具有完整追溯、主链和独立状态的注册表 |
| AG-TURN | AG | active | src-tauri/src/ag/verification.rs::development_scenarios_execute_real_core_and_release_isolated_state |
| AG-TOOL | AG | active | src-tauri/src/ag/verification.rs::development_scenarios_execute_real_core_and_release_isolated_state |
| AG-ASSIST | AG | active | src/services/agRuntime.test.ts::finishes assist lifecycle with terminal event |
| AG-MODEL-CATALOG | AG | active | src/store/assistRuntime.test.ts::resolves explicit capability preference to the specified model |
| AG-VISUAL-WORKBENCH | AG | planned | deferred: agent-visual-workbench-slice-2 |
| AG-ACTION-ENGINE | AG | active | src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| AST-MEMORY | AST | active | deferred: phase-5 |
| CBT-BUILD | CBT | active | deferred: phase-5 |
| DE-DIFF | DE | active | src-tauri/tests/core_chain.rs::accepted_proposal_flows_through_de_to_ws_landing |
| DOC-CONVERT | DOC | active | src-tauri/src/doc/routes.rs::save_from_edit_blocks_native_docx_and_roundtrips_bdocx_page_setup |
| ED-EDIT | ED | active | src/components/ed/extensions/EditorExtensions.test.ts::Callout / CoverPage / TocBlock / MathNode / Pagination HR / Table colgroup 扩展往返与离线 NodeView 交互正常（无原生系统弹窗） |
| ED-DECOR | ED | active | deferred: phase-5 |
| KB-RETRIEVE | KB | active | deferred: phase-5 |
| PRV-VIEW | PRV | active | src/components/prv/PrvToolbar.test.tsx::PrvPanel(docx) 收到 binder:doc-saved 时清缓存并递增 reloadKey 重载；enterEdit 按已有草稿/会话状态去重触发 |
| REF-INJECT | REF | active | deferred: phase-5 |
| DATA-MIGRATE | SYS | active | deferred: phase-5 |
| IPC-CALL | SYS | active | src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc |
| SYS-UI-BRIDGE | SYS | active | src-tauri/src/ipc/ui_bridge.rs::hub_cancel_turn_invalidates_pending_and_drops_late_response_with_zero_side_effect |
| SYS-ACTION-BUS | SYS | active | src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| CLOUD-AUTH | SYS | active | deferred: phase-5 |
| CLOUD-GATE | SYS | active | deferred: phase-5 |
| CLOUD-INVOKE | SYS | active | deferred: phase-5 |
| APP-CLOSE | SYS | active | deferred: phase-5 |
| TPL-FLOW | TPL | active | deferred: phase-5 |
| WS-FS | WS | active | deferred: phase-5 |
| WS-DIFF-APPLY | WS | active | src-tauri/tests/core_chain.rs::accepted_proposal_flows_through_de_to_ws_landing |
| WS-TIMELINE | WS | active | deferred: phase-5 |
| WS-SAVE | WS | active | src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc |
| WS-OPERATION | WS | active | src-tauri/src/workspace/operation.rs::plan_freezes_real_baseline_and_execute_requires_bound_resolved_decision |

### 规则注册表

| rule_id | 域 | 主链路 | 来源文档 | registry_status | 测试覆盖 |
| --- | --- | --- | --- | --- | --- |
| BR-PCG-DATA-001 | DATA | PCG-GENERATE | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md | registered | scripts/test_governance.test.mjs::接受具有完整追溯、主链和独立状态的注册表 |
| BR-PCG-STATE-001 | STATE | PCG-GENERATE | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md | registered | scripts/test_governance.test.mjs::接受具有完整追溯、主链和独立状态的注册表 |
| BR-PCG-VERIFY-001 | VERIFY | PCG-AUDIT | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md | registered | scripts/test_governance.test.mjs::接受具有完整追溯、主链和独立状态的注册表 |
| BR-PCG-VERIFY-002 | VERIFY | PCG-AUDIT | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md | registered | scripts/test_governance.test.mjs::接受具有完整追溯、主链和独立状态的注册表 |
| BR-CORE-STATE-001 | STATE | DE-DIFF, ED-EDIT, WS-SAVE | docs/00_core/A-CORE-C-T-01_三态模型.md | registered | src/services/deRuntime.test.ts::acceptDiff：当前编辑器草稿 diff 只确认 accepted，不调用旧落盘重开路径, src/services/deRuntime.test.ts::acceptDiff：非活动 LogicalState 预览后仍可由用户显式接受, src/services/edRuntime.test.ts::Wave 4 F2：DOCX 2.0 活跃标签连续预览 2 张 ude_batch（draftAfterContent 为 HTML），Cmd+S 传 PM JSON 时自动接受而非误标过期；手工改写正文后保存仍触发过期, src/services/edRuntime.test.ts::保存即接受：先持久化 accepted，再写盘，成功后才显示已保存, src/services/edRuntime.test.ts::保存当前手动编辑时使旧 pending Diff 失效，而非把旧卡误裁决为接受 |
| BR-CORE-STATE-002 | STATE | DE-DIFF, WS-DIFF-APPLY | docs/00_core/A-CORE-C-T-01_三态模型.md | registered | src/components/de/DiffReview.test.tsx::W3（DIFF-P2-03）：后台 SM-WS-02 ApplyError（可重试错误码）保留重试按钮，WS_SAVE_CONFLICT 不允许重试, src/services/deRuntime.test.ts::W3（DIFF-P2-03）：后台 ApplyError 重试带 retry=true 调 de.accept_diff，WS_SAVE_CONFLICT 落为 conflict, src/services/deRuntime.test.ts::acceptDiff：未打开文档保留 de.accept_diff 后台路径 |
| BR-CORE-STATE-003 | STATE | DE-DIFF, ED-EDIT, ED-DECOR, WS-SAVE | docs/00_core/A-CORE-C-T-01_三态模型.md | registered | src-tauri/src/ipc/system_tests.rs::opened_background_diff_migrates_to_logical_review_without_disk_write, src/services/deRuntime.test.ts::promotePendingDiffOnOpen：目标打开后只迁移到 LogicalState 路径，保持 pending, src/services/deRuntime.test.ts::rejectDiff：打开后迁移的非活动 LogicalState 可回滚且卡片仍可拒绝 |
| BR-ACCT-STATE-001 | STATE | CLOUD-AUTH | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md | registered | src-tauri/src/acct/session.rs::delegates_to_sys_and_clears_on_unauth, src-tauri/src/acct/session.rs::prompt_only_when_needed_no_repeat_no_offline_disturb, src-tauri/src/acct/session.rs::reauth_required_triggers_reliably |
| BR-ACCT-DATA-001 | DATA | CLOUD-AUTH | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md | registered | src-tauri/src/acct/token.rs::corrupt_payload_is_deleted_not_crashing, src-tauri/src/acct/token.rs::expiry_and_restore_roundtrip, src-tauri/src/acct/token.rs::missing_store_entry_is_unauthenticated, src-tauri/src/acct/token.rs::renew_success_replaces_failure_clears, src-tauri/src/acct/token.rs::store_and_clear_leaves_no_residue |
| BR-ACCT-DATA-002 | DATA | CLOUD-AUTH | docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md | registered | MISSING |
| BR-AG-DATA-017 | DATA | AG-VISUAL-WORKBENCH | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md | registered | src-tauri/src/ag/ui_tools.rs::build_visual_capture_attachment_validates_mime_size_and_data_only_envelope, src-tauri/src/ag/ui_tools.rs::format_bridge_response_json_preserves_payload_and_propagates_ipc_error, src-tauri/tests/sm_broadcast.rs::ui_bridge_tauri_event_roundtrip_end_to_end |
| BR-AG-DATA-018 | DATA | AG-ACTION-ENGINE | docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md | registered | src-tauri/src/action_engine/registry.rs::registry_rejects_duplicates_and_tracks_ui_mounted_availability, src-tauri/src/ag/docx_ude_tools.rs::docx_edit_model_receipt_strips_prepared_operations_and_base64_image_data_uris, src-tauri/src/ag/docx_ude_tools.rs::docx_op_catalog_column_chart_query_and_block_domain_return_series_color_spec_directly, src-tauri/src/ag/prompts.rs::html_craft_prompt_declares_ude_primitives, src-tauri/src/ag/skill_registry.rs::load_skill_enforces_dedup_max_per_call_budget_and_path_traversal_guard, src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| BR-AG-STATE-006 | STATE | AG-VISUAL-WORKBENCH | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md | registered | src-tauri/src/ag/turn_loop_batch.rs::sm_ag_05_passes_warning_only_audit_and_only_refines_on_error, src-tauri/src/ag/visual_self_check.rs::direct_ui_capture_visual_transitions_through_sm_ag_05_and_invalidates_on_edit, src-tauri/src/ag/visual_self_check.rs::invalidate_on_document_mutation_clears_check_passed_and_requires_recheck, src-tauri/src/ag/visual_self_check.rs::observer_bridge_and_native_admissions_are_recorded_distinctly, src-tauri/src/ag/visual_self_check.rs::self_check_exhausts_budget_after_two_refinement_rounds_preventing_loop, src-tauri/src/ag/visual_self_check.rs::self_check_refines_within_budget_and_passes_when_clean, src-tauri/src/ag/visual_self_check.rs::terminal_state_rejects_late_events_and_cancel_works_from_any_active_state, src-tauri/src/ag/visual_self_check.rs::text_only_model_is_forbidden_from_entering_capturing_visual |
| BR-AG-STATE-007 | STATE | AG-ACTION-ENGINE | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md | registered | src-tauri/src/ag/policy_engine.rs::policy_engine_enforces_three_hard_gates_and_opens_s0_s1_by_default, src-tauri/src/ag/policy_engine.rs::policy_engine_gates_collaborative_file_creation_readonly_and_workbook_targets, src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| BR-AG-STATE-001 | STATE | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/model_output.rs::fixed_transport_runs_production_control_decoder_without_model_or_editor, src-tauri/src/ag/turn.rs::cancel_error_and_terminals_are_frozen, src-tauri/src/ag/turn.rs::clarification_is_non_terminal_and_cancelable, src-tauri/src/ag/turn.rs::lifecycle_streaming_only_reachable_through_gate, src-tauri/src/ag/turn.rs::tool_and_decision_paths_resume_assembling_without_completing, src-tauri/src/ag/turn_control.rs::bounded_async_wait_handles_ready_timeout_disconnect_and_notify_cancel, src-tauri/src/ag/turn_control.rs::cancel_rejects_wrong_or_missing_turn, src-tauri/src/ag/turn_control.rs::cancelling_parked_clarification_removes_resume_identity_and_returns_task_run, src-tauri/src/ag/turn_control.rs::clarification_resume_claims_same_turn_once_and_rejects_identity_drift, src-tauri/src/ag/turn_control.rs::different_sessions_may_hold_active_turns_concurrently, src-tauri/src/ag/turn_control.rs::session_has_one_active_turn_and_cancel_reaches_backend_control, src-tauri/src/ag/turn_control.rs::simple_clarification_resumes_same_turn_without_task_run, src-tauri/src/ag/turn_core_adapter.rs::gate_denial_preserves_distinct_commercial_reasons_and_reauth_flag, src-tauri/src/ag/turn_loop_provider.rs::length_retry_directive_switches_on_reasoning_share, src-tauri/src/ag/turn_loop_provider.rs::rejected_output_budget_is_detected_from_upstream_400, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_action_handoff_corrects_before_prose_and_supports_explicit_stages, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_budget_denial_stops_before_first_or_next_model_call, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_gate_denied_never_calls_model_or_tools, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_invalid_control_and_truncation_end_as_error, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_plain_conversation_does_not_call_tools, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_real_glob_reassembles_regates_and_finishes_once, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_text_tool_action_cannot_execute_and_correction_uses_native_channel, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_v2_loading_editor_allows_chat_glob_and_only_reads_acquired_logical_state, src-tauri/src/ag/turn_runtime.rs::output_length_freezes_execution_and_delivers_one_failure_baseline_with_actual_capacity, src/components/ag/AgentUI.test.tsx::其他会话运行中，新会话仍可发送且不释放原会话的活动回合 |
| BR-AG-DATA-003 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/doc_review_tools.rs::compare_docs_produces_structured_block_hunks_and_summary, src-tauri/src/ag/doc_review_tools.rs::enhanced_search_text_supports_filters_wildcard_any_term_and_context_blocks, src-tauri/src/ag/edit_runtime_tests.rs::live_editor_base_only_applies_to_current_target, src-tauri/src/ag/edit_runtime_tests.rs::style_ops_with_structured_base_is_not_mixed_payload, src-tauri/src/ag/target_set.rs::append_task_run_targets_with_trace_propagates_turn_id_and_falls_back_to_agent_turns, src-tauri/src/ag/target_set.rs::initial_targets_only_include_current_and_explicit_existing_documents, src-tauri/src/ag/target_set.rs::scope_candidates_are_existing_normalized_new_members_only, src-tauri/src/ag/target_set.rs::task_run_targets_persist_monotonically_with_provenance, src-tauri/src/ag/task.rs::scope_decision_appends_frozen_targets_only_on_confirm, src-tauri/src/ag/task_runtime.rs::completed_create_document_bundle_authorizes_only_after_resource_exists, src-tauri/src/ag/task_runtime.rs::create_empty_docx_decision_confirm_authorizes_target_for_immediate_docx_edit, src-tauri/src/ag/task_runtime.rs::decision_answer_param_trims_bounds_and_ignores_empty, src-tauri/src/ag/task_runtime.rs::scope_decision_route_freezes_normalized_existing_workspace_targets, src-tauri/src/ag/tool_exec.rs::oversized_json_array_truncation_preserves_valid_json_and_summary, src-tauri/src/ag/tool_platform.rs::platform_registry_filters_definitions_and_prompts_by_grant, src-tauri/src/ag/turn_control.rs::clarification_keeps_a_monotonic_edit_target_set_without_creating_task_run, src-tauri/src/ag/turn_tool_loop.rs::write_tool_blocked_synthesizes_blocked_completion_instead_of_edit_tool_required, src-tauri/src/ag/vision_tools.rs::read_image_parses_png_dimensions_encodes_base64_and_gates_vision_models, src-tauri/src/de/generate.rs::de_side_rejects_target_outside_explicit_edit_target_set |
| BR-AG-VERIFY-001 | VERIFY | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn.rs::gate_guard_permits_only_when_passed |
| BR-AG-STATE-005 | STATE | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_tool_loop.rs::completion_settlement_keeps_partial_active_but_marks_blocked_and_report_only_failed, src-tauri/src/ag/turn_tool_loop.rs::write_tool_blocked_synthesizes_blocked_completion_instead_of_edit_tool_required |
| BR-AG-PERSIST-001 | PERSIST | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/capability_runtime.rs::failure_after_proposal_commit_boundary_remains_unknown, src-tauri/src/ag/capability_runtime.rs::historical_unknown_with_pre_write_failure_code_no_longer_blocks_new_effect, src-tauri/src/ag/capability_runtime.rs::legacy_proposal_argument_error_requires_no_batch_proof_before_new_effect, src-tauri/src/ag/capability_runtime.rs::owned_port_cancel_and_timeout_preserve_late_real_proposal_without_replay_or_terminal_rewrite, src-tauri/src/ag/capability_runtime.rs::owned_port_duplicate_failure_and_pre_cancel_never_replay_an_effect, src-tauri/src/ag/capability_runtime.rs::owned_port_resource_scan_does_not_block_cancel_or_timeout_terminal_persistence, src-tauri/src/ag/capability_runtime.rs::proposal_parameter_failure_before_commit_is_not_an_unknown_effect, src-tauri/src/ag/capability_runtime.rs::resolved_pending_diff_clears_stale_unknown_effect, src-tauri/src/ag/history.rs::checkpoint_roundtrip_survives_reload_and_density_updates, src-tauri/src/ag/history.rs::delete_session_cascades_checkpoint_rows, src-tauri/src/ag/history.rs::delete_session_removes_only_selected_agent_session_history, src-tauri/src/ag/history.rs::file_database_reopen_preserves_history_but_never_restores_execution_authority, src-tauri/src/ag/history.rs::persisted_turn_preserves_assistant_usage_timestamps_and_continuation_roundtrip, src-tauri/src/ag/history.rs::session_fork_lineage_roundtrips_and_defaults_to_none, src-tauri/src/ag/history.rs::sessions_and_turns_roundtrip_by_workspace_and_session, src-tauri/src/ag/history.rs::soft_archive_marks_oldest_inactive_session_when_payloads_exceed_limit, src-tauri/src/ag/turn_events.rs::append_only_sequence_filters_internal_events_and_freezes_after_terminal, src-tauri/src/ag/turn_events.rs::safe_event_query_is_workspace_scoped_and_committed_rows_cannot_update, src-tauri/src/ag/turn_runtime.rs::session_context_budget_event_is_additive_with_stable_contract, src-tauri/src/db/mod.rs::migration_v20_preserves_real_seven_column_events_from_v18_and_v19, src-tauri/src/db/mod.rs::migration_v20_rolls_back_missing_identity_and_conflicting_facts, src/components/ag/AgentUI.test.tsx::compacts the model view without clearing the visible message flow, src/components/ag/AgentUI.test.tsx::keeps the source session and returns a branch carrying lineage, src/components/ag/AgentUI.test.tsx::labels deterministic fallback honestly instead of pretending an AI summary, src/components/ag/AgentUI.test.tsx::shows a calm context capsule without any ceiling warning, src/components/ag/AgentUI.test.tsx::shows the AI summary label for llm mode and keeps the popover readable, src/services/agRuntime.test.ts::deletes one persisted agent session and persists remaining metadata, src/services/agRuntime.test.ts::hydrates turn messages, inline tool summaries, and diff refs without reviving missing diffs, src/services/agRuntime.test.ts::启动错误单独持久化，保持未完成且不进入下轮模型历史, src/services/agRuntime.test.ts::无工具/无 diff 的纯文本回合产生单一 text 段并透传 done.usage, src/services/agRuntime.test.ts::旧错误缓存从原事件恢复失败正文，去重且忽略跨回合及终态后片段，不恢复执行权, src/services/agRuntime.test.ts::重启将 failure 恢复到未完成提示，保持 assistant 正文原样且不自动续跑 |
| BR-AG-UI-001 | UI | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src/components/ag/AgentUI.test.tsx::W2-B：decision 片段按回合时序展示问题、选项与自由输入, src/components/ag/AgentUI.test.tsx::W2-C：同一 requestId 的决策回执只写一次，取消回执同样保留, src/components/ag/AgentUI.test.tsx::batch entry preserves real receipts, stops on mismatch and does not manufacture a pass, src/components/ag/AgentUI.test.tsx::exposes production read recovery paths through the existing isolated selector, src/components/ag/AgentUI.test.tsx::keeps successor request and action when the old submission finishes, src/components/ag/AgentUI.test.tsx::labels automatic decision continuation as core evidence rather than a user click, src/components/ag/AgentUI.test.tsx::releases the verification controls after a cancelled follow-up and permits another run, src/components/ag/AgentUI.test.tsx::selects the isolated budget scenario and separates internal counts from safe events, src/components/ag/AgentUI.test.tsx::sends cancellation only to its verification identity and retains transport failure, src/components/ag/AgentUI.test.tsx::shows actual receipts without declaring business success and blocks double start, src/components/ag/AgentUI.test.tsx::多段决策恢复复用原助手消息时，耗时按首段 startedAt 到终段 completedAt 统计（不冻结于首段挂起时刻）, src/components/ag/AgentUI.test.tsx::按 turnId 回填 done 事件的 token 用量后，末条消息页脚稳定展示 ↑xxxk ↓xxk, src/services/agRuntime.test.ts::projects cancel/decline as a receipt without answer fields, src/services/agRuntime.test.ts::执行回执投影与工具身份绑定，畸形回执不冒充成功且不触发重试 |
| BR-AG-STATE-002 | STATE | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/capability_runtime.rs::failure_after_proposal_commit_boundary_remains_unknown, src-tauri/src/ag/capability_runtime.rs::historical_unknown_with_pre_write_failure_code_no_longer_blocks_new_effect, src-tauri/src/ag/capability_runtime.rs::legacy_proposal_argument_error_requires_no_batch_proof_before_new_effect, src-tauri/src/ag/capability_runtime.rs::owned_port_cancel_and_timeout_preserve_late_real_proposal_without_replay_or_terminal_rewrite, src-tauri/src/ag/capability_runtime.rs::owned_port_duplicate_failure_and_pre_cancel_never_replay_an_effect, src-tauri/src/ag/capability_runtime.rs::owned_port_resource_scan_does_not_block_cancel_or_timeout_terminal_persistence, src-tauri/src/ag/capability_runtime.rs::proposal_parameter_failure_before_commit_is_not_an_unknown_effect, src-tauri/src/ag/capability_runtime.rs::resolved_pending_diff_clears_stale_unknown_effect, src-tauri/src/ag/edit_runtime_tests.rs::block_ops_rejects_conflicting_anchor_usage, src-tauri/src/ag/edit_runtime_tests.rs::guard_propose_edit_target_rejects_non_existent_path, src-tauri/src/ag/model_output.rs::fixed_transport_native_tools_run_real_argument_and_control_validation, src-tauri/src/ag/model_output.rs::response_control_is_shared_without_requiring_domain_argument_duplicates, src-tauri/src/ag/task_runtime.rs::create_empty_docx_decision_confirm_authorizes_target_for_immediate_docx_edit, src-tauri/src/ag/tool.rs::cancel_aborts_from_any_active_state, src-tauri/src/ag/tool.rs::loop_error_aborts_from_any_active_state, src-tauri/src/ag/tool.rs::loop_validate_inject_limit_and_terminals, src-tauri/src/ag/tool.rs::validate_rejects_unregistered_overreach_and_direct_write, src-tauri/src/ag/tool_exec.rs::read_deadline_cancellation_and_late_results_do_not_become_success, src-tauri/src/ag/tool_platform.rs::hosted_tools_never_enter_sync_parallel_read_prefetch_pool, src-tauri/src/ag/tool_platform.rs::pipeline_enforces_monotonic_guard_even_after_allow_pre_hook, src-tauri/src/ag/tool_registry.rs::common_parameter_contract_rejects_shape_without_consuming_effects, src-tauri/src/ag/turn_loop_batch.rs::cross_file_writes_continue_serially_while_same_file_or_unknown_target_early_stops, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_action_handoff_corrects_before_prose_and_supports_explicit_stages, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_duplicate_tool_identity_never_reexecutes_or_partially_runs_batch, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_permission_rejection_and_execution_failure_remain_distinct, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_real_glob_reassembles_regates_and_finishes_once, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_text_tool_action_cannot_execute_and_correction_uses_native_channel, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_v2_loading_editor_allows_chat_glob_and_only_reads_acquired_logical_state, src-tauri/src/ag/turn_runtime.rs::output_length_freezes_execution_and_delivers_one_failure_baseline_with_actual_capacity, src-tauri/src/ag/turn_tool_dispatch.rs::autonomous_create_document_auto_executes_with_operation_items_and_guards_dirty_delete, src-tauri/src/ag/turn_tool_loop.rs::correction_final_only_distinguishes_read_and_non_read_calls, src-tauri/src/ag/turn_tool_loop.rs::multi_tool_call_batch_uses_transition_instead_of_direct_state_reset, src-tauri/src/ag/turn_tool_loop.rs::production_max_tool_loop_rounds_matches_core_engine_limit, src-tauri/src/ag/turn_tool_loop.rs::production_tool_loop_has_one_transition_validated_state_broadcast_owner, src-tauri/src/ag/turn_tool_loop.rs::repeat_tool_call_detector_canonicalizes_keys_and_escalates_at_3_and_5, src-tauri/src/ag/turn_tool_loop.rs::write_barrier_segment_planner_splits_mixed_read_and_write_batches, src/components/ag/AgentUI.test.tsx::按会话记住显式选择，重启恢复，新会话保持默认协作，损坏偏好回落标准 |
| BR-AG-DATA-011 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_tool_loop.rs::tool_receipt_projection_binds_grant_identity_and_actual_products, src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板 |
| BR-AG-DATA-012 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/block_ops.rs::unique_fingerprint_relocates_drifted_block_id_and_ambiguous_fails_closed, src-tauri/src/ag/turn_proposal_projection.rs::patch_tool_result_next_base_preserves_docx_ude_revision_and_falls_back_for_legacy, src-tauri/src/ag/turn_tool_loop.rs::proposal_result_projection_derives_card_count_and_keeps_pending_semantics |
| BR-AG-DATA-013 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_tool_loop.rs::round_response_validation_rejects_final_only_tools_and_defers_failed_rounds |
| BR-AG-DATA-001 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/block_ops.rs::long_block_ops_are_accepted_and_grouped_by_adjudication_group, src-tauri/src/ag/blocks.rs::read_context_normalizes_dot_and_case_paths_without_disk_fallback, src-tauri/src/ag/context.rs::prompt_package_v2_trace_changes_with_dynamic_source_and_records_truncation, src-tauri/src/ag/tool_exec.rs::read_cursor_normalizes_dot_slash_and_case_variants, src-tauri/src/ag/turn_prompt.rs::history_fitting_counts_escaping_and_keeps_current_request_references_and_receipts, src-tauri/src/ag/turn_runtime.rs::context_v2_missing_open_snapshot_never_reads_disk_even_through_path_alias, src/services/agRuntime.test.ts::closed cached sessions remain unavailable for the frozen turn, not ready snapshots, src/services/agRuntime.test.ts::createEmpty docx confirmation opens blank docx, updates activeTarget, and resumes ag_start_turn ready for docx_edit |
| BR-AG-DATA-008 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/tool_exec.rs::evidence_ledger_is_derived_from_runtime_context_and_successful_readonly_tools, src-tauri/src/ag/turn_loop_batch.rs::next_base_backfill_excludes_workbook_ops_and_requires_matching_active_snapshot_path, src-tauri/src/ag/turn_runtime.rs::agent_context_facts_fail_closed_on_logical_state_drift, src-tauri/src/ag/turn_runtime.rs::context_response_rejects_wrong_identity_duplicate_cancelled_and_late_delivery, src-tauri/src/ag/turn_runtime.rs::context_v2_missing_open_snapshot_never_reads_disk_even_through_path_alias, src-tauri/src/ag/turn_runtime.rs::context_v2_preview_facts_are_derived_and_bounded, src-tauri/src/ag/turn_runtime.rs::context_v2_strict_identity_availability_and_version_dispatch, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_v2_loading_editor_allows_chat_glob_and_only_reads_acquired_logical_state, src/services/agRuntime.test.ts::BDocx 快照统一采用 DocxUde 单一真值 docRevision + doc-v1-* hash，非 BDocx 保持原样, src/services/agRuntime.test.ts::closed cached sessions remain unavailable for the frozen turn, not ready snapshots, src/services/agRuntime.test.ts::context requests cannot cross session or survive a terminal event, src/services/agRuntime.test.ts::freezes LogicalState session facts, explicit selection, and proposal state without document body, src/services/agRuntime.test.ts::projects previewed cards as facts and omits queued previews, src/services/agRuntime.test.ts::v2 greeting freezes identity without serializing an unready rich editor, src/services/agRuntime.test.ts::仅汇总当前会话最近 3 条已裁决 accepted/rejected DiffCard 摘要并过滤 pending 与其他会话 |
| BR-AG-OBS-001 | OBS | AG-TURN, AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/target_set.rs::append_task_run_targets_with_trace_propagates_turn_id_and_falls_back_to_agent_turns, src-tauri/src/ag/tool_exec.rs::evidence_ledger_is_derived_from_runtime_context_and_successful_readonly_tools, src-tauri/src/ag/turn_events.rs::protocol_diagnostics_and_reconciliation_log_only_fixed_fields, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change, src-tauri/src/ag/turn_runtime.rs::output_length_freezes_execution_and_delivers_one_failure_baseline_with_actual_capacity |
| BR-AG-DATA-002 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/assist_prompt.rs::assist_messages_cap_oversized_selection_and_prefix, src-tauri/src/ag/assist_prompt.rs::assist_messages_omit_host_internal_coordinates, src-tauri/src/ag/assist_prompt.rs::inline_message_prefers_refinement_base_text, src-tauri/src/ag/block_ops.rs::delete_node_allows_content_block_and_rejects_container, src-tauri/src/ag/block_ops.rs::insert_new_block_gets_fallback_unique_block_id, src-tauri/src/ag/compaction.rs::legacy_pinned_state_json_without_new_fields_deserializes, src-tauri/src/ag/context.rs::budget_ledger_matches_wire_unicode_escaping_and_unknown_layers, src-tauri/src/ag/context.rs::layer_order_is_fixed_and_matches_enum, src-tauri/src/ag/context.rs::prompt_package_v2_trace_changes_with_dynamic_source_and_records_truncation, src-tauri/src/ag/turn_loop_batch.rs::docx_op_catalog_dedup_resets_after_l2_compaction, src-tauri/src/ag/turn_loop_budget.rs::l2_compaction_dedup_reset_count_survives_audit_metadata_allowlist, src-tauri/src/ag/turn_prompt.rs::edit_resume_message_distinguishes_previewed_from_background_pending_proposals, src-tauri/src/ag/turn_prompt.rs::edit_resume_message_projects_only_this_session_pending_proposals, src-tauri/src/ag/turn_prompt.rs::model_visible_agent_context_facts_keeps_only_previewed_pending_previews, src-tauri/src/ag/turn_prompt.rs::production_history_assembly_preserves_long_prior_answer_without_a_second_budget, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change, src-tauri/src/ag/turn_runtime.rs::preserve_prefix_on_decision_resume_keeps_segment1_prefix_byte_identical_and_appends_new_doc |
| BR-AG-STATE-004 | STATE | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_runtime.rs::runtime_profile_is_required_and_unknown_values_fail_closed, src/services/agRuntime.test.ts::rejects an unavailable selected AgentEdit model before invoking the backend |
| BR-AG-STATE-003 | STATE | AG-ASSIST | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/assist.rs::dismiss_anchor_lost_and_terminals_frozen, src-tauri/src/ag/assist.rs::parse_underflow_remains_visible_to_caller, src-tauri/src/ag/assist.rs::parses_autocomplete_candidates_from_fenced_multiline_or_object_json, src-tauri/src/ag/assist.rs::parses_autocomplete_candidates_from_json_or_numbered_lines, src-tauri/src/ag/assist.rs::throttle_gate_request_present_accept_and_silent_paths, src-tauri/src/ag/assist_prompt.rs::autocomplete_message_keeps_json_candidate_contract, src/components/ag/AgentUI.test.tsx::does not pick while composing text, src/components/ag/AgentUI.test.tsx::ignores numeric picks outside editor keyboard scope, src/components/ag/AgentUI.test.tsx::keeps a visible empty state when generation returns no suggestions, src/components/ed/EditorCore.test.tsx::成功时经 ED apply 恰好一次并回写 accept, src/services/agRuntime.test.ts::finishes assist lifecycle with terminal event, src/services/agRuntime.test.ts::forwards assist anchor context and returns autocomplete candidates, src/sheet/sheetCore.test.ts::解析 TSV 并去除代码围栏, src/store/assistRuntime.test.ts::can keep the top placement adjacent with an explicit inline height, src/store/assistRuntime.test.ts::compresses only when the visible host boundary is genuinely narrow, src/store/assistRuntime.test.ts::debounces repeated assist triggers, src/store/assistRuntime.test.ts::drops returned content after the active assist session closes, src/store/assistRuntime.test.ts::flips autocomplete above the cursor near the lower boundary, src/store/assistRuntime.test.ts::ignores stale autocomplete suggestions after a newer request starts, src/store/assistRuntime.test.ts::keeps autocomplete failure reason for diagnostics, src/store/assistRuntime.test.ts::keeps the overlay inside a narrow visible boundary, src/store/assistRuntime.test.ts::keeps the preferred control width when the document anchor is visually zoomed, src/store/assistRuntime.test.ts::places autocomplete below the cursor by default, src/store/assistRuntime.test.ts::places inline assist above and centered on the selection, src/store/assistRuntime.test.ts::prefers end alignment for autocomplete when close to the right boundary, src/store/assistRuntime.test.ts::replaces inline request id for refine and ignores stale preview, src/store/assistRuntime.test.ts::updates only the current visual anchor during reposition, src/store/assistRuntime.test.ts::uses a compact inline height to keep the popover adjacent to the selection, src/store/assistRuntime.test.ts::uses end alignment when autocomplete would overflow to the right |
| BR-AG-DATA-006 | DATA | AG-MODEL-CATALOG | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src/store/assistRuntime.test.ts::keeps source layering across preset defaults and byok additions, src/store/assistRuntime.test.ts::migrates the retired deepseek-pro preset to deepseek-v4-pro, src/store/assistRuntime.test.ts::replaces a colliding manual BYOK entry with cloud preset metadata |
| BR-AG-DATA-007 | DATA | AG-MODEL-CATALOG | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_control.rs::resumed_turn_keeps_initial_model_even_when_client_selection_changes, src/components/ag/AgentUI.test.tsx::聊天菜单同步 Flash 预设，但保留旧选择直到用户手动切换, src/services/agRuntime.test.ts::forwards provider/model into ag_request_assist, src/services/agRuntime.test.ts::openAutocompleteAssist 解析能力偏好模型并透传, src/services/agRuntime.test.ts::rejects an unavailable selected AgentEdit model before invoking the backend, src/store/assistRuntime.test.ts::does not replace a removed global choice or a preset missing from refreshed catalog, src/store/assistRuntime.test.ts::keeps an unavailable explicit choice instead of falling back, src/store/assistRuntime.test.ts::resolves explicit capability preference to the specified model, src/store/assistRuntime.test.ts::resolves followGlobal to the global default model |
| BR-AG-DATA-009 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/edit_runtime_tests.rs::block_ops_target_existence_distinguishes_replace_document |
| BR-AG-DATA-010 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/block_ops.rs::non_adjacent_group_between_mid_block_and_append_is_rejected_with_guidance, src-tauri/src/ag/block_ops.rs::same_anchor_inserts_share_one_group_in_source_order, src-tauri/src/ag/block_ops.rs::single_card_payload_over_64kb_is_rejected, src-tauri/src/ag/edit_runtime_tests.rs::block_ops_rejects_conflicting_anchor_usage |
| BR-AG-DATA-014 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/prompts.rs::xlsx_craft_prompt_declares_phase3_primitives, src-tauri/src/ag/spreadsheet_tools.rs::spreadsheet_overview_and_range_read_real_xlsx_via_doc_pipeline, src-tauri/src/ag/xlsx_edit_tools.rs::quote_full_loop_a4_to_a7_manual_edit_agent_read_propose_reject_accept_save, src-tauri/src/ag/xlsx_edit_tools.rs::translate_xlsx_edit_ops_maps_cell_and_style_vocabulary, src-tauri/src/ag/xlsx_edit_tools.rs::translate_xlsx_edit_ops_rejects_unknown_missing_sheet_and_over_budget, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_applies_merge_layout_filter_chart_cf_and_validation_in_one_draft_transaction, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_data_dedupe_removes_duplicate_rows_and_reject_restores, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_data_replace_joins_cell_batch_in_one_draft_transaction, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_data_sort_orders_rows_in_draft_and_reject_restores, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_page_setup_flows_through_draft_accept_and_save_to_ooxml, src-tauri/src/ag/xlsx_edit_tools.rs::xlsx_edit_schema_declares_all_ready_ops_and_sheet_routing, src-tauri/src/ag/xlsx_ude_tools.rs::catalog_filters_by_domain_and_query_and_marks_planned_ops_unavailable, src-tauri/src/ag/xlsx_ude_tools.rs::inspect_reads_blank_workbook_with_zero_based_coords_and_draft_guidance, src-tauri/src/ag/xlsx_ude_tools.rs::lint_reports_formula_errors_chart_source_and_sqref_problems |
| BR-AG-DATA-015 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/tool_exec.rs::successful_tool_evidence_records_web_search_and_web_fetch_sources, src-tauri/src/ag/web_research.rs::web_research_url_guard_blocks_ssrf_and_allows_public_https |
| BR-AG-DATA-016 | DATA | AG-TOOL | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/format_convert_tools.rs::format_convert_supports_txt_md_pair_discloses_loss_and_rejects_unsupported_formats |
| BR-AG-VERIFY-002 | VERIFY | AG-VISUAL-WORKBENCH | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/ui_tools.rs::authorize_ui_tool_enforces_four_tiers_vision_downgrade_and_x_forbid_012, src-tauri/src/ag/ui_tools.rs::build_visual_capture_attachment_validates_mime_size_and_data_only_envelope, src-tauri/tests/sm_broadcast.rs::ui_bridge_tauri_event_roundtrip_end_to_end |
| BR-AG-VERIFY-003 | VERIFY | AG-ACTION-ENGINE | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/policy_engine.rs::policy_engine_enforces_three_hard_gates_and_opens_s0_s1_by_default, src-tauri/src/ag/policy_engine.rs::policy_engine_gates_collaborative_file_creation_readonly_and_workbook_targets, src-tauri/src/ag/tool_registry.rs::explicit_delete_authorization_enforces_guardrails, src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| BR-AG-DATA-019 | DATA | AG-MODEL-CATALOG | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/vision_tools.rs::cold_start_vision_support_is_stable_across_sessions_via_gateway_snapshot_and_descriptor_seed, src-tauri/src/ag/vision_tools.rs::read_image_parses_png_dimensions_encodes_base64_and_gates_vision_models, src-tauri/src/ent/gateway/catalog.rs::ensure_model_catalog_for_refetches_and_overwrites_when_snapshot_is_legacy, src-tauri/src/ent/gateway/catalog.rs::legacy_bare_array_snapshot_is_ignored_as_stale, src-tauri/src/ent/gateway/catalog.rs::versioned_snapshot_overwrites_stale_entries_instead_of_skipping, src/services/agRuntime.test.ts::startTurn forwards public L3 modelDescriptor capabilities without secrets |
| BR-AG-DATA-020 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/attachments.rs::stage_unstage_and_build_multimodal_user_content_enforces_isolation_and_modality_gate, src-tauri/src/ag/turn_runtime.rs::apply_multimodal_user_content_targets_current_user_input_layer |
| BR-AG-DATA-021 | DATA | AG-ACTION-ENGINE | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/map/color.rs::builds_quantile_breaks_and_legend_ranges, src-tauri/src/map/color.rs::parses_and_normalizes_colors, src-tauri/src/map/color.rs::value_position_grows_with_value, src-tauri/src/map/data.rs::decodes_natural_earth_countries_with_real_geometry, src-tauri/src/map/interactive.rs::wraps_map_into_self_contained_interactive_fragment, src-tauri/src/map/mod.rs::china_scope_fails_closed_with_compliance_reason, src-tauri/src/map/mod.rs::interactive_mode_emits_html_fragment_and_persists_it, src-tauri/src/map/mod.rs::persists_png_and_svg_under_workspace_assets_and_reuses_cache, src-tauri/src/map/mod.rs::renders_end_to_end_and_names_asset_by_content_hash, src-tauri/src/map/projection.rs::projects_world_into_canvas_within_padding, src-tauri/src/map/raster.rs::rasterizes_svg_to_png_magic_bytes, src-tauri/src/map/render.rs::legacy_highlight_spec_still_renders, src-tauri/src/map/render.rs::rejects_unmatched_values_instead_of_drawing_empty_map, src-tauri/src/map/render.rs::renders_choropleth_world_map_with_legend_and_markers, src-tauri/src/map/spec.rs::auto_resolution_follows_viewport_span, src-tauri/src/map/spec.rs::parses_legacy_and_data_driven_fields, src-tauri/src/map/spec.rs::rejects_china_scope_with_compliance_reason, src-tauri/src/map/spec.rs::rejects_invalid_bbox_and_unsorted_breaks |
| BR-AG-OBS-002 | OBS | AG-TURN, AG-ACTION-ENGINE, AG-ASSIST | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | scripts/release_macos.test.mjs::assertReleaseBuildForbidsEvalTrace：正式发布配置放行，任意 eval-trace 注入硬拒绝, src-tauri/src/ag/action_meta_tools.rs::action_discover_and_policy_telemetry_never_leak_raw_query_or_break_denial, src-tauri/src/ag/dev_log.rs::sanitize_meta_strips_secrets_content_and_host_abs_paths, src-tauri/src/ag/dev_log.rs::sink_writes_dual_tracks_with_monotonic_seq_and_no_duplicates, src-tauri/src/ag/dev_log.rs::workspace_hash_redacts_host_path_to_12_hex_chars, src-tauri/src/ag/prompt_runtime.rs::prompt_prefix_fingerprint_detects_stability_and_cache_break_segments, src-tauri/src/ag/target_set.rs::target_set_telemetry_hashes_paths_and_records_g3_rejection, src-tauri/src/ag/tool_platform.rs::observability_tool_hook_preserves_pipeline_outcome_and_emits_sanitized_trace, src-tauri/src/ag/turn_events.rs::audit_metadata_preserves_obs_m0_metrics_and_strips_content_or_secrets, src-tauri/src/ag/turn_loop_budget.rs::l2_compaction_dedup_reset_count_survives_audit_metadata_allowlist, src-tauri/src/ag/turn_tool_dispatch.rs::invoke_action_inner_failure_or_denied_maps_to_outer_failure, src-tauri/src/ent/telemetry.rs::command_event_whitelist_rejects_unknown_event_and_meta, src-tauri/src/ent/telemetry.rs::sanitize_scalar_redacts_email_and_all_path_forms, src-tauri/src/ent/telemetry.rs::sanitize_telemetry_event_strips_sensitive_keys_and_paths, src/services/agRuntime.test.ts::sanitizeFeMeta 剔除正文与密钥键并截断宿主机绝对路径 |
| BR-AG-OBS-003 | OBS | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/action_meta_tools.rs::action_discover_and_policy_telemetry_never_leak_raw_query_or_break_denial, src-tauri/src/ag/dev_log.rs::active_trace_context_backfills_missing_trace_and_session_ids, src-tauri/src/ag/dev_log.rs::cargo_test_binaries_never_overwrite_latest_symlink, src-tauri/src/ag/dev_log.rs::sink_rotates_trace_file_and_bounds_ring_buffer_without_panicking, src-tauri/src/ag/dev_log.rs::sink_writes_dual_tracks_with_monotonic_seq_and_no_duplicates, src-tauri/src/ag/dev_log.rs::terminal_summary_is_compact_and_single_line, src-tauri/src/ag/prompt_runtime.rs::prompt_prefix_fingerprint_detects_stability_and_cache_break_segments, src-tauri/src/ag/target_set.rs::target_set_telemetry_hashes_paths_and_records_g3_rejection, src-tauri/src/ag/tool_platform.rs::observability_tool_hook_preserves_pipeline_outcome_and_emits_sanitized_trace, src-tauri/src/ag/turn_events.rs::audit_metadata_preserves_obs_m0_metrics_and_strips_content_or_secrets, src/services/agRuntime.test.ts::sanitizeFeMeta 剔除正文与密钥键并截断宿主机绝对路径 |
| BR-AG-STATE-004 | STATE | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_runtime.rs::runtime_profile_is_required_and_unknown_values_fail_closed, src/services/agRuntime.test.ts::rejects an unavailable selected AgentEdit model before invoking the backend |
| BR-AG-DATA-011 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src-tauri/src/ag/turn_tool_loop.rs::tool_receipt_projection_binds_grant_identity_and_actual_products, src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板 |
| BR-AG-PERSIST-002 | PERSIST | AG-TURN | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md | registered | src/services/agRuntime.test.ts::rejects an unavailable selected AgentEdit model before invoking the backend |
| BR-AG-DATA-004 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md | registered | src-tauri/src/ag/context.rs::oversized_latest_history_keeps_user_and_marks_unicode_answer_excerpt, src-tauri/src/ag/context.rs::prompt_package_v2_trace_changes_with_dynamic_source_and_records_truncation, src-tauri/src/ag/context.rs::scope_history_separates_same_doc_from_cross_doc, src-tauri/src/ag/model_output.rs::fixed_transport_native_tools_run_real_argument_and_control_validation, src-tauri/src/ag/model_output.rs::fixed_transport_runs_production_control_decoder_without_model_or_editor, src-tauri/src/ag/model_output.rs::prompt_greeting_example_is_valid_control_not_placeholder_json, src-tauri/src/ag/model_output.rs::response_control_is_shared_without_requiring_domain_argument_duplicates, src-tauri/src/ag/prompt_runtime.rs::history_projection_does_not_use_current_prompt_keywords, src-tauri/src/ag/turn_loop_provider.rs::echoed_data_fence_is_stripped_before_delivery, src-tauri/src/ag/turn_prompt.rs::history_fitting_counts_escaping_and_keeps_current_request_references_and_receipts, src-tauri/src/ag/turn_prompt.rs::production_history_assembly_preserves_long_prior_answer_without_a_second_budget, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_action_handoff_corrects_before_prose_and_supports_explicit_stages, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_invalid_control_and_truncation_end_as_error, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_real_glob_reassembles_regates_and_finishes_once, src-tauri/src/ag/turn_runtime.rs::history_scope_rejects_cross_workspace_session_and_unknown_roles |
| BR-AG-DATA-005 | DATA | AG-TURN | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md | registered | src-tauri/src/ag/blocks.rs::reading_projection_preserves_order_cells_entities_and_avoids_nested_duplicates, src-tauri/src/ag/context.rs::budget_exact_threshold_uses_one_global_rounding_step, src-tauri/src/ag/context.rs::budget_ledger_matches_wire_unicode_escaping_and_unknown_layers, src-tauri/src/ag/context.rs::measure_prompt_budget_strips_image_base64_and_charges_fixed_image_tokens, src-tauri/src/ag/context.rs::oversized_latest_history_keeps_user_and_marks_unicode_answer_excerpt, src-tauri/src/ag/context.rs::select_recent_history_keeps_newest_drops_oldest, src-tauri/src/ag/edit_runtime_tests.rs::block_ops_accepts_long_chapter_within_single_call_cap, src-tauri/src/ag/prompt_runtime.rs::budget_stages_and_safe_failure_do_not_include_content, src-tauri/src/ag/prompt_runtime.rs::continuation_reserve_does_not_erase_short_conversation_history, src-tauri/src/ag/prompt_runtime.rs::long_current_doc_edit_guard_allows_after_read_tool, src-tauri/src/ag/prompt_runtime.rs::long_current_doc_uses_manifest_and_requires_tool_read_before_edit, src-tauri/src/ag/prompt_runtime.rs::rejected_output_budget_is_learned_downward_only, src-tauri/src/ag/prompt_runtime.rs::round_output_budget_converges_tool_audit_and_post_decision_rounds, src-tauri/src/ag/tool_exec.rs::read_doc_blocks_scope_returns_only_selected_blocks_without_full_content, src-tauri/src/ag/turn_events.rs::budget_checkpoints_keep_stage_and_ordinals_across_emitter_recreation, src-tauri/src/ag/turn_prompt.rs::history_fitting_counts_escaping_and_keeps_current_request_references_and_receipts, src-tauri/src/ag/turn_prompt.rs::production_history_assembly_preserves_long_prior_answer_without_a_second_budget, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_budget_denial_stops_before_first_or_next_model_call, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change, src-tauri/src/ag/turn_tool_loop.rs::shrink_session_history_decrements_remaining_excess_and_preserves_newest_turn, src/components/ag/AgentUI.test.tsx::selects the isolated budget scenario and separates internal counts from safe events |
| BR-AST-DATA-001 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/store.rs::active_excludes_revoked_management_sees_all, src-tauri/src/ast/store.rs::queries_are_workspace_scoped |
| BR-AST-STATE-001 | STATE | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/capture.rs::capture_writes_visible_traceable_entry_and_rejects_incomplete, src-tauri/src/ast/capture.rs::revoke_stops_supply_and_is_irreversible, src-tauri/src/ast/capture.rs::sm_ast01_matrix_and_revoke_irreversible |
| BR-AST-DATA-002 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/supply.rs::empty_when_no_memory, src-tauri/src/ast/supply.rs::supply_includes_session_bucket_only_when_session_id_present, src-tauri/src/ast/supply.rs::supply_inside_active_trace_context_backfills_trace_id, src-tauri/src/ast/supply.rs::supply_with_trace_emits_explicit_trace_and_session_id |
| BR-AST-DATA-003 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/reclassify.rs::reclassify_rejects_fact_to_user, src-tauri/src/ast/user.rs::rejects_project_facts_and_session_context_in_user_scope, src-tauri/src/ast/user.rs::user_scope_has_no_workspace_dimension |
| BR-AST-DATA-004 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/capture.rs::capture_dedupes_and_enforces_workspace_limit, src-tauri/src/ast/session.rs::revoked_auto_fingerprint_is_suppressed_but_explicit_can_rewrite |
| BR-AST-DATA-005 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/reclassify.rs::session_to_workspace_upgrade_keeps_origin_and_marks_confirmed, src-tauri/src/ast/session.rs::fork_clones_active_entries_with_new_ids_and_keeps_origin, src-tauri/src/ast/session.rs::purge_removes_active_and_revoked_rows_for_session_only, src-tauri/src/ast/session.rs::revoked_auto_fingerprint_is_suppressed_but_explicit_can_rewrite, src-tauri/src/ast/session.rs::writes_lists_and_isolates_by_workspace_and_session, src-tauri/src/ast/supply.rs::supply_includes_session_bucket_only_when_session_id_present, src-tauri/src/db/mod.rs::migration_v32_adds_session_memory_entries |
| BR-AST-DATA-006 | DATA | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/reclassify.rs::workspace_to_session_downgrade_leaves_revoked_fingerprint_barrier, src-tauri/src/ast/tier_guard.rs::auto_user_is_forbidden, src-tauri/src/ast/tier_guard.rs::explicit_long_term_declaration_keeps_user_scope, src-tauri/src/ast/tier_guard.rs::invalid_scope_defaults_to_session, src-tauri/src/ast/tier_guard.rs::temporary_test_signal_forces_session, src-tauri/src/ast/tier_guard.rs::user_fact_downgrades_to_workspace |
| BR-AST-STATE-002 | STATE | AST-MEMORY | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md | registered | src-tauri/src/ast/reclassify.rs::reclassify_rejects_fact_to_user, src-tauri/src/ast/reclassify.rs::session_to_workspace_upgrade_keeps_origin_and_marks_confirmed, src-tauri/src/ast/reclassify.rs::workspace_to_session_downgrade_leaves_revoked_fingerprint_barrier |
| BR-CBT-STATE-001 | STATE | CBT-BUILD | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md | registered | src-tauri/src/cbt/build.rs::failure_pauses_interrupt_anywhere_terminals_frozen, src-tauri/src/cbt/build.rs::fallback_out_is_output_signal_never_transitions, src-tauri/src/cbt/build.rs::lifecycle_requires_plan_confirm_and_adjudication |
| BR-CBT-DATA-001 | DATA | CBT-BUILD | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md | registered | src-tauri/src/cbt/apply.rs::new_doc_empty_baseline_modify_has_baseline_no_file_write, src-tauri/src/cbt/apply.rs::proposals_preserve_task_order_for_per_item_adjudication |
| BR-CBT-PERSIST-001 | PERSIST | CBT-BUILD | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md | registered | src-tauri/src/cbt/build.rs::run_persistence_recovers_non_terminal_only |
| BR-CBT-STATE-002 | STATE | CBT-BUILD | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md | registered | src-tauri/src/cbt/takeover.rs::handoff_requires_confirm_and_ack, src-tauri/src/cbt/takeover.rs::never_dual_active_nor_dual_dead |
| BR-DE-DATA-001 | DATA | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/ag/block_ops.rs::proposal_batch_defaults_to_independent_blocks_and_only_merges_named_neighbors, src-tauri/src/ag/block_ops.rs::proposal_batch_rejects_non_adjacent_forced_group, src-tauri/src/ag/capability_runtime.rs::proposal_parameter_failure_before_commit_is_not_an_unknown_effect, src-tauri/src/de/generate.rs::modify_requires_located_anchor_else_genfailed, src-tauri/src/de/generate.rs::new_doc_skips_anchor_locate, src/services/deRuntime.test.ts::Wave 2（F1 / F6）：7-op 与 1-op 单块重叠保留 6 处非重叠残余，全部接受/LIFO 全部拒绝完整闭环且累计覆盖后透传 turnId, src/services/edOperations.test.ts::projects list containers with delete_node only, list items readonly, and list paragraphs writable |
| BR-DE-DATA-002 | DATA | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/ag/docx_ude_tools.rs::build_ude_semantic_labels_describes_pure_style_and_header_footer_batches, src-tauri/src/de/generate.rs::payload_shape_new_vs_modify, src-tauri/src/de/mod.rs::normalize_diff_summary_text_strips_prosemirror_json_and_normalizes_empty_doc, src-tauri/src/de/routes.rs::image_snapshot_update_is_projected_back_into_history_details, src-tauri/src/de/store.rs::payload_persist_and_load_roundtrip, src-tauri/src/workspace/diff_apply.rs::persist_image_diff_snapshots_is_complete_idempotent_and_immutable, src-tauri/src/workspace/diff_apply.rs::persist_image_diff_snapshots_rejects_untrusted_paths_and_hashes, src/components/de/DiffReview.test.tsx::F4（DIFF-P1-14）：纯样式与页眉页脚 ude_batch 卡片紧凑态展示样式摘要标签，展开展示逐项操作明细, src/components/de/DiffReview.test.tsx::styleOps 存在 → 默认仅显示摘要，展开后渲染样式标签, src/components/de/DiffReview.test.tsx::tableOps 存在时显示结构操作数量，展开后显示逐项语义和前后网格尺寸, src/components/de/DiffReview.test.tsx::删除操作明确展示原图片状态且声明保留项目源文件, src/components/de/DiffReview.test.tsx::单元格底纹修改展开后显示准确坐标、前后色块和十六进制值, src/components/de/DiffReview.test.tsx::按独立 blockId 展示每个节点的精确前后文本, src/components/de/DiffReview.test.tsx::默认紧凑态按标题、位置、红删、绿增、操作五行渲染；无位置信息时不渲染位置行, src/components/ed/EditorCore.test.tsx::同一图片组合缩放、对齐、移动只应用一次原始快照并生成一张完整 Diff 快照, src/services/deRuntime.test.ts::ImageOperation 前后实例和受影响 Block 与同一 DiffView 绑定, src/services/deRuntime.test.ts::persistImageDiffSnapshots：经受控 command 持久化完整前后图片快照, src/services/edOperations.test.ts::projects list containers with delete_node only, list items readonly, and list paragraphs writable, src/services/edOperations.test.ts::严格恢复持久化的前后图片快照并拒绝路径漂移或部分字段 |
| BR-DE-STATE-001 | STATE | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/de/mod.rs::lifecycle_and_accept_is_only_path_to_apply, src-tauri/src/de/mod.rs::status_mapping_drives_terminal_guard, src-tauri/src/de/mod.rs::terminals_are_exclusive_and_irreversible, src-tauri/src/de/routes.rs::background_accept_disallows_existing_bdocx_but_allows_new_docx_creation, src-tauri/src/de/routes.rs::resolve_diff_trace_context_backfills_turn_and_session_from_proposal_batch_and_payload, src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc, src-tauri/src/ipc/system_tests.rs::rejected_diff_keeps_disk_and_reopen_unchanged_through_tauri_ipc, src/components/de/DiffReview.test.tsx::Wave 2（F1）：局部重叠保留的 pending DiffCard 展示已覆盖/残余计数且保留接受与拒绝操作, src/components/de/DiffReview.test.tsx::批量完成后不显示终态栏, src/components/de/DiffReview.test.tsx::批量应用中显示进度栏, src/components/de/DiffReview.test.tsx::有待裁决修改时显示批量操作按钮, src/services/deRuntime.test.ts::DIFF-P0-04：rejectDiff 活跃回滚失败时不提交后端 de.reject_diff，杜绝僵尸改稿, src/services/deRuntime.test.ts::DIFF-P0-07：切离标签页后接受已应用草稿自动补传 open_session 基线参数, src/services/deRuntime.test.ts::W3：非激活纯文本 replace_block 拒绝前校验目标行匹配，行已漂移时报 conflict 且不误覆盖, src/services/deRuntime.test.ts::Wave 2（F1 / F6）：7-op 与 1-op 单块重叠保留 6 处非重叠残余，全部接受/LIFO 全部拒绝完整闭环且累计覆盖后透传 turnId, src/services/deRuntime.test.ts::addDiff 追加；reset 清空, src/services/deRuntime.test.ts::applyBackendState 投影后端态：Pending→pending，Accepted→accepted；终态不回退, src/services/deRuntime.test.ts::setLocalView 推进非终态过渡呈现；attachMeta 回填元数据不改状态, src/services/deRuntime.test.ts::三终态互斥不可逆：本地呈现 setLocalView 不覆盖后端终态 |
| BR-DE-STATE-002 | STATE | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/de/expiry.rs::expiry_is_conservative_when_undetectable, src-tauri/src/de/lifecycle.rs::list_sweep_expire_roundtrip_on_db, src-tauri/src/de/lifecycle.rs::sweep_expiry_timeout_external_and_conservative, src-tauri/src/de/routes.rs::event_driven_expiry_expires_drifted_background_diff_conservatively |
| BR-DE-DATA-003 | DATA | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/de/expiry.rs::overlap_recheck_prevents_stale_overwrite, src-tauri/src/de/lifecycle.rs::sweep_conflicts_overlap_stale_only, src/components/de/DiffReview.test.tsx::Wave 2（F1）：局部重叠保留的 pending DiffCard 展示已覆盖/残余计数且保留接受与拒绝操作, src/services/deRuntime.test.ts::Wave 2（F1 / F6）：7-op 与 1-op 单块重叠保留 6 处非重叠残余，全部接受/LIFO 全部拒绝完整闭环且累计覆盖后透传 turnId |
| BR-DE-DATA-004 | DATA | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src-tauri/src/ag/xlsx_edit_tools.rs::quote_full_loop_a4_to_a7_manual_edit_agent_read_propose_reject_accept_save, src-tauri/src/de/xlsx_diff.rs::xlsx_diff_proposal_lifecycle_idempotent_accept_reject_and_sibling_expiry, src/sheet/sheetCore.test.ts::折叠单元格/样式补丁并统计格数 |
| BR-DE-DATA-005 | DATA | DE-DIFF | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md | registered | src/services/deRuntime.test.ts::rejectDiff：回滚后若完整内容仍不同于草稿前快照，则保留 dirty |
| BR-DOC-DATA-001 | DATA | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src-tauri/src/doc/convert.rs::chain_separation_routes_edit_and_preview_independently, src/components/ws/WorkspaceUI.test.tsx::首次创建 EditDraft 时刷新工作区列表并打开编辑器；已存在 EditDraft 与会话时直接激活标签不重复打开, src/services/docService.test.ts::createDocxDraft 默认 overwrite=false，并透传 alreadyExisted 复用状态 |
| BR-DOC-STATE-001 | STATE | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src-tauri/src/doc/convert.rs::forbidden_transitions_return_none, src-tauri/src/doc/convert.rs::lifecycle_fail_isolation_and_retry |
| BR-DOC-DATA-002 | DATA | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src-tauri/src/de/routes.rs::background_docx_diff_render_forwards_page_setup_from_style_ops, src-tauri/src/doc/edit_chain.rs::html_docx_roundtrip_preserves_subset_natively, src-tauri/src/doc/edit_chain.rs::image_interaction_results_roundtrip_in_document_flow_natively, src-tauri/src/doc/native_docx/ooxml_validator.rs::validates_docx_with_w14_para_id_and_binder_anchors_custom_xml, src-tauri/src/doc/style_subset.rs::classify_three_tiers_unknown_conservative, src-tauri/src/doc/style_subset.rs::loss_report_surfaces_all_non_required, src/components/ed/extensions/EditorExtensions.test.ts::VML 文本框 px→pt 换算防 WPS 宽度溢出，且五角星等非矩形形状输出标准 coordsize + VML path 双向往返, src/components/ed/extensions/EditorExtensions.test.ts::applyStyleUpdateToEditor 单事务级联更新匹配样式的全部块，patchStylesXml 精确更新或追加样式定义, src/components/ed/extensions/EditorExtensions.test.ts::patchHeaderFooterXml 输出多段落、对齐与 PAGE/NUMPAGES/DATE 简单域，并保留原根节点声明, src/components/ed/extensions/EditorExtensions.test.ts::pmToDocxPatch 宽进严出：外部乱序 <w:sectPr>（headerReference 在 pgMar 之后）写回时自动按 ECMA-376 CT_SectPr 顺序规范化, src/components/ed/extensions/EditorExtensions.test.ts::删除段内混排图片/公式/超链接且文字不变时，patchDocxFromPmJson 必须重建段落而非复活旧 origXml, src/components/ed/extensions/EditorExtensions.test.ts::彻底切轨后导出 2.0.0 版本标识且不再暴露旧 v2FeatureFlag 回滚开关, src/docxUde/docxUde.test.ts::ED-HF-FIELD-ROUNDTRIP-01：headerFooter.set('第 {PAGE} 页 / 共 {NUMPAGES} 页') → 紧邻水合零 contentHash 漂移 → 保存落盘重开后 docx_inspect 完整读回 {PAGE}/{NUMPAGES}, src/docxUde/docxUde.test.ts::ED-MATH-HASH-FIX-01（F3/F2）：L2 范数公式（\\| / \\big* / \\Vert / \\vert / \\mid / \\langle / \\rangle）OMML 转换与预检，以及活跃编辑器默认属性/TrailingNode 补全后同 docRevision 零假 UDE_STALE_DOCUMENT, src/docxUde/docxUde.test.ts::ED-MATH-UDE-FIX-01（F1/F4）：\\mathcal/\\mathbb/\\mathbf/\\boldsymbol 等字体宏与 \\!/~ 间距转 OMML、UDE 暂存前置预检拒止未知宏、以及建表单 InlineRunSpec 对象不崩 TypeError, src/services/docService.test.ts::checkDocxQuality 调用 doc.check_quality 并透传可选 html, src/services/docService.test.ts::createDocxDraft 默认 overwrite=false，并透传 alreadyExisted 复用状态 |
| BR-DOC-DATA-003 | DATA | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src-tauri/src/doc/block_backfill.rs::backfill_avoids_collision_with_existing, src-tauri/src/doc/block_backfill.rs::backfill_injects_missing_keeps_existing_dedups, src-tauri/src/doc/block_backfill.rs::inject_missing_data_block_ids_adds_and_dedups_block_tags, src-tauri/src/doc/block_backfill.rs::inject_missing_data_block_ids_keeps_unique_existing_ids, src-tauri/src/doc/block_backfill.rs::roundtrip_below_threshold_rebuilds |
| BR-DOC-DATA-004 | DATA | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src-tauri/src/doc/xlsx_formula.rs::evaluates_arithmetic_sum_chained_deps_errors_and_honestly_flags_unsupported, src-tauri/src/doc/xlsx_formula.rs::evaluates_m4_excel_functions_if_vlookup_index_match_sumif_text_and_date, src-tauri/src/doc/xlsx_formula.rs::evaluates_s2_new_functions_cross_sheet_and_ref_shift, src-tauri/src/doc/xlsx_formula.rs::evaluates_stage2_financial_statistical_math_text_info_array_and_cross_sheet_shift, src-tauri/src/doc/xlsx_formula.rs::workbook_graph_links_cross_sheet_chain_and_marks_cycles, src-tauri/src/doc/xlsx_formula.rs::workbook_ref_scanner_handles_quoted_names_dollar_signs_and_ranges, src-tauri/src/doc/xlsx_formula.rs::wp1_2_t_formula_01_cross_sheet_ast_dollar_deps_range_watcher_cycle_and_v_cache, src-tauri/src/doc/xlsx_formula.rs::wp1_2_t_formula_02_five_bug_fixes_date1904_and_16_business_finance_functions, src-tauri/src/doc/xlsx_styles.rs::append_styles_roundtrips_bold_underline_strike_colors_borders_and_numfmt, src-tauri/src/doc/xlsx_styles.rs::styles_resolve_theme_tint_colors_instead_of_hardcoded_fallback, src-tauri/src/doc/xlsx_styles.rs::theme_color_tint_resolves_toward_white_and_black, src-tauri/src/doc/xlsx_styles.rs::theme_palette_parses_srgb_and_sysclr_slots_in_ooxml_order, src-tauri/src/doc/xlsx_validator.rs::strict_validator_rejects_multi_root_row_order_child_order_and_inline_str_formula, src-tauri/src/doc/xlsx_validator.rs::validator_accepts_valid_blank_and_rejects_malformed_xml_or_dangling_rel, src/sheet/sheetCore.test.ts::LayoutIndex 支持 10 万行 O(log N) 坐标互查、四象限冻结与动态列宽调整 |
| BR-DOC-DATA-005 | DATA | DOC-CONVERT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md | registered | src/services/docService.test.ts::相对 media 路径 → asset URL（拼接绝对路径） |
| BR-ED-STATE-001 | STATE | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorCore.test.tsx::同一图片组合缩放、对齐、移动只应用一次原始快照并生成一张完整 Diff 快照, src/components/ed/extensions/EditorExtensions.test.ts::把 OOXML 物理长度按 96dpi 规范为 px, src/components/shell/ShellComponents.test.tsx::declares Tauri permissions required by the close persistence hook, src/services/deRuntime.test.ts::generateSampleDiff：以当前编辑器 LogicalState 为 before，不退回 stale 缓存, src/services/edOperations.test.ts::projects list containers with delete_node only, list items readonly, and list paragraphs writable, src/services/edOperations.test.ts::独立图片段落可上下移动，并保持 Block、媒体属性和图片 NodeSelection, src/services/workspaceRuntime.test.ts::restoreActiveWorkspace restores only persisted open tabs and aligns current document, src/store/edState.test.ts::materializes only the current BDocx revision when a snapshot needs HTML |
| BR-ED-STATE-003 | STATE | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorControls.test.tsx::保存失败展示具体原因，重试成功清除错误, src/services/edRuntime.test.ts::保存冲突 → 保持 dirty 并返回 conflict，等待用户显式覆盖或重载 |
| BR-ED-DATA-013 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorCore.test.tsx::PLAIN-TEXT-HOST-01：.txt 由 CodeMirror 宿主装载，编辑写回保持 CRLF 并置脏, src/components/ed/EditorCore.test.tsx::PLAIN-TEXT-HOST-01：代码/配置文件按扩展名懒加载语法高亮，纯文本保持无语言包, src/components/ed/EditorCore.test.tsx::PLAIN-TEXT-HOST-01：纯文本换行/制表符/行尾在磁盘与编辑视图往返中逐字保持 |
| BR-ED-DATA-001 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorControls.test.tsx::控件直接挂到选中图片 NodeView 上方，主条保留高频裁剪与环绕，通用操作收纳至更多菜单且删除走受控操作, src/components/ed/EditorCore.test.tsx::同一图片组合缩放、对齐、移动只应用一次原始快照并生成一张完整 Diff 快照, src/components/ed/extensions/EditorExtensions.test.ts::保持唯一 ID，修复缺失和重复且不复用, src/components/ed/extensions/EditorExtensions.test.ts::既有且唯一的 id 全部保持稳定（返回 null=不改）, src/docxUde/docxUde.test.ts::ED-MATH-HASH-FIX-01（F3/F2）：L2 范数公式（\\| / \\big* / \\Vert / \\vert / \\mid / \\langle / \\rangle）OMML 转换与预检，以及活跃编辑器默认属性/TrailingNode 补全后同 docRevision 零假 UDE_STALE_DOCUMENT, src/docxUde/docxUde.test.ts::ED-MATH-UDE-FIX-01（F1/F4）：\\mathcal/\\mathbb/\\mathbf/\\boldsymbol 等字体宏与 \\!/~ 间距转 OMML、UDE 暂存前置预检拒止未知宏、以及建表单 InlineRunSpec 对象不崩 TypeError, src/services/edOperations.test.ts::projects list containers with delete_node only, list items readonly, and list paragraphs writable, src/services/edOperations.test.ts::独立图片段落可上下移动，并保持 Block、媒体属性和图片 NodeSelection |
| BR-ED-DATA-004 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/services/edRuntime.test.ts::AllSelection（0..doc.content.size）在容器块起始文档上回落到首个内容块并收集全部 blockIds, src/services/edRuntime.test.ts::纯文本块：偏移 = 文本位置（含中文） |
| BR-ED-DATA-002 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/services/edRuntime.test.ts::md → Markdown Codec 终态模型（editFormat=markdown/contentFormat=html） |
| BR-ED-DATA-006 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/extensions/EditorExtensions.test.ts::把 CommonMark/GFM 结构解析为终态 ProseMirror 节点, src/services/edRuntime.test.ts::Wave 5 F2：plan_workspace_operation 新建含 3 行待办表格的 .md 在后台随 saveAllOpenDocuments 成功保存, src/services/edRuntime.test.ts::Wave 5 F2：含末尾待办表格/任务列表的 Markdown 经 TipTap TrailingNode 注入尾部空段落后仍可无损往返 |
| BR-ED-VERIFY-001 | VERIFY | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/extensions/EditorExtensions.test.ts::把 CommonMark/GFM 结构解析为终态 ProseMirror 节点 |
| BR-ED-DATA-005 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src-tauri/src/ag/blocks.rs::extract_block_attrs_text_align, src-tauri/src/ag/blocks.rs::extract_marks_nested_entities_and_void, src-tauri/src/ag/blocks.rs::extract_marks_offsets_on_plain_text_plane, src/services/edOperations.test.ts::mark 段 range 在块内纯文本平面 + attrs 透出 |
| BR-ED-DATA-007 | DATA | ED-EDIT, AG-TOOL, DE-DIFF | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/de/DiffReview.test.tsx::单元格底纹修改展开后显示准确坐标、前后色块和十六进制值, src/components/ed/EditorControls.test.tsx::控件直接挂到活动 TableView wrapper，主条精简为高频结构动作，通用项收纳至更多菜单且 mousedown 不丢失选区, src/components/ed/extensions/EditorExtensions.test.ts::只接受不透明六位十六进制或等价 rgb，并统一为大写, src/services/edOperations.test.ts::投影表格行列、单元格和会话锚 |
| BR-ED-DATA-003 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorControls.test.tsx::HeaderFooterInlineBar 支持快捷插入 {PAGE}/{NUMPAGES}/{DATE} 域并提交对齐方式, src/components/ed/EditorControls.test.tsx::HorizontalRuler 点击标尺轨道新增制表位、单击切换对齐、双击删除并写回 ooxmlTabs, src/components/ed/EditorControls.test.tsx::buildFunctionPlotSvg 支持图例（showLegend）与等比例坐标轴（equalAspect）, src/components/ed/EditorControls.test.tsx::detectMermaidTheme/setMermaidTheme 与 detectMermaidDirection/setMermaidDirection 准确读写 Mermaid 源码指令, src/components/ed/EditorControls.test.tsx::控件直接挂到选中图片 NodeView 上方，主条保留高频裁剪与环绕，通用操作收纳至更多菜单且删除走受控操作, src/components/ed/EditorCore.test.tsx::切文档重置撤销栈且装载不入历史，Cmd+Z 不会撤销出上一文档内容, src/components/ed/EditorCore.test.tsx::同一图片组合缩放、对齐、移动只应用一次原始快照并生成一张完整 Diff 快照, src/components/ed/EditorCore.test.tsx::正文粘贴 MathLive 剪贴板片段为可编辑行内公式, src/components/ed/extensions/EditorExtensions.test.ts::ED-TABLE-COLWIDTH-CLIP-FIX-01（B1-b）：缩小多列表格列宽至 490px 时清除遗留 col.minWidth 并同步跨页重复表头宽度，且钳制异常 1px 列宽 >= 24px, src/components/ed/extensions/EditorExtensions.test.ts::Wave 3 F2：缩小 3 列表格 colwidth 总和至 430px 后，DOM <colgroup> 列宽总和与表格渲染宽度同步收缩至 430px（≤ 容器宽度 602px）, src/components/ed/extensions/EditorExtensions.test.ts::Wave 5 F5：ColumnChart 静态 generateHTML 输出保留 data-block-id 与非 0x0 盒尺寸（离屏快照无 NodeView 兼容）, src/components/ed/extensions/EditorExtensions.test.ts::applyStyleUpdateToEditor 单事务级联更新匹配样式的全部块，patchStylesXml 精确更新或追加样式定义, src/components/ed/extensions/EditorExtensions.test.ts::keeps both page footers fixed to their page coordinates while edits move the body, src/components/ed/extensions/EditorExtensions.test.ts::patchHeaderFooterXml 输出多段落、对齐与 PAGE/NUMPAGES/DATE 简单域，并保留原根节点声明, src/components/ed/extensions/EditorExtensions.test.ts::保持唯一 ID，修复缺失和重复且不复用, src/components/ed/extensions/EditorExtensions.test.ts::彻底切轨后导出 2.0.0 版本标识且不再暴露旧 v2FeatureFlag 回滚开关, src/components/ed/extensions/EditorExtensions.test.ts::把 OOXML 物理长度按 96dpi 规范为 px, src/components/ed/extensions/PaginationSuite.test.ts::F2 协同（Wave 2）：首块为独立 coverPage 且未设 slot=first 时，默认开启首页不同（封面页零页眉/零页脚，正文页眉页码从第 2 页起显示）, src/components/ed/extensions/PaginationSuite.test.ts::FollowUpChain 放行有界收敛并在重复原因 >3 次或总轮次 >=6 时熔断, src/components/ed/extensions/PaginationSuite.test.ts::LTR 只有纵向进入下一行且横向回到行首才接受断点, src/components/ed/extensions/PaginationSuite.test.ts::default, even and first page capacities are applied to the same continuous flow, src/components/ed/extensions/PaginationSuite.test.ts::diffExtentsWithoutPageGaps 纳入首块 margin-top 并按块间缝 top/bottom 分离跨页外边距归属, src/components/ed/extensions/PaginationSuite.test.ts::front/behind 浮层节点返回零占位单调区间，不因拖拽负偏移破坏分页高度计算, src/components/ed/extensions/PaginationSuite.test.ts::layout revisions reject stale commits and invalid stage transitions, src/components/ed/extensions/PaginationSuite.test.ts::odd-section parity blanks are allocated before choosing subsequent even-page capacity, src/components/ed/extensions/PaginationSuite.test.ts::tight document line spacing is independent of glyph bounds above the paragraph box, src/components/ed/extensions/PaginationSuite.test.ts::原子 Block 与旧规则等价，并保留精确满页语义, src/components/ed/extensions/PaginationSuite.test.ts::双栏纵向节末尾含零高度分节符转横向节时，断点精准落在横向节首块且不与上一节末段同页；双行合并表头正确上报 tableHeaderRows=2, src/components/ed/extensions/PaginationSuite.test.ts::完全相同 → true；0.5px 容差内 → true, src/components/ed/extensions/PaginationSuite.test.ts::扣除一个分页缝后恢复连续内容坐标, src/components/ed/extensions/PaginationSuite.test.ts::断点前插入时 plan 与 side:-1 widget 同步后移, src/components/ed/extensions/PaginationSuite.test.ts::相邻 top 差分 + 末块 bottom+marginBottom, src/components/ed/extensions/PaginationSuite.test.ts::真实行尾测量只撤下段内页缝，Block 物理分页始终保留, src/components/ed/extensions/PaginationSuite.test.ts::空序列 → 无缝 + 末页满补, src/components/ed/extensions/PaginationSuite.test.ts::页底 front/behind 浮层锚点若剩余页高不足以容纳浮层底边，整体推进到下一页防跨缝垂落，且不改变后续正文重叠流高, src/docxUde/docxUde.test.ts::ED-HF-FIELD-ROUNDTRIP-01：headerFooter.set('第 {PAGE} 页 / 共 {NUMPAGES} 页') → 紧邻水合零 contentHash 漂移 → 保存落盘重开后 docx_inspect 完整读回 {PAGE}/{NUMPAGES}, src/docxUde/docxUde.test.ts::Wave 2（F2/F5）: 封面导出默认写 <w:titlePg/>；新建表格单 ID 归一（无 b_tbl vs b_x 漂移）；table.format/set_cell/block.format 回执摘要可核验, src/docxUde/docxUde.test.ts::Wave 3（P0 F1/F2）: Callout block.format(lineHeight) 下传子段 + 非段落块诚实告警；table.set_cell/table.format 列宽全列同步, src/docxUde/docxUde.test.ts::Wave 4（P1 F1）: block.insert(coverPage) 返回的 contentHash 与紧随 docx_inspect 水合后的 contentHash 逐字一致, src/docxUde/docxUde.test.ts::Wave 5 F3：docx_inspect(blocks) 为 columnChart / tocBlock / shape 投影可读摘要与 chartSummary，不再返回空 logicalText, src/docxUde/docxUde.test.ts::table.set_cell colwidth 归一化/拒止/null清除回归：'148px' 归一为 [148] 整列同步，非法值报阻断诊断拒写，null 清整列与 ooxmlColWidthsTwips, src/services/docService.test.ts::相对 media 路径 → asset URL（拼接绝对路径）, src/services/edOperations.test.ts::sanitizeSvgMarkup 与 renderVisualAssetToDataUrl 放行安全 SVG 并拒绝脚本/外部链接，且 applyImageOperations 写入 visualKind/visualSpec, src/services/edOperations.test.ts::独立图片段落可上下移动，并保持 Block、媒体属性和图片 NodeSelection |
| BR-ED-DATA-012 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorCore.test.tsx::新打开的流式文档首次取编辑区宽度并固定，编辑区 resize 不会再次改宽, src/components/ed/EditorCore.test.tsx::重新打开文档时恢复已保存的缩放与滚动位置，且不产生脏态, src/store/edState.test.ts::拒绝负数或非有限阅读位置，损坏滚动值按未记录处理, src/store/edState.test.ts::按文档持久化固定缩放与阅读位置，旧版已存 zoom 视作已初始化 |
| BR-ED-STATE-002 | STATE | ED-DECOR | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/extensions/EditorExtensions.test.ts::空映射 → 无装饰（复位） |
| BR-ED-DATA-008 | DATA | ED-EDIT, AG-TURN | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src-tauri/src/ag/turn_runtime.rs::agent_context_facts_fail_closed_on_logical_state_drift, src-tauri/src/ipc/system_tests.rs::bdocx_snapshot_persists_and_restores_page_setup_through_ipc, src/services/agRuntime.test.ts::freezes LogicalState session facts, explicit selection, and proposal state without document body |
| BR-ED-DATA-009 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorCore.test.tsx::工作区 HTML 嵌入块可经 Markdown、编辑器 HTML 快照和 Markdown 重开往返, src/components/ed/EditorCore.test.tsx::组件路径按文档位置编码，普通链接或非工作区引用不升级为嵌入块 |
| BR-ED-DATA-010 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorCore.test.tsx::ED-HTML-2-2：⌘F/⌘H 查找替换、无 token 主题注入 :root、A4/缩放与 Delete 删除, src/components/ed/EditorCore.test.tsx::复杂的交互页面与简单静态 HTML 均经 ParseMap 无损索引, src/components/ed/EditorCore.test.tsx::独立 HTML 经 HTML-UDE ParseMap 定位正文并只写回目标区间，保留 Canvas 与脚本原样, src/services/edRuntime.test.ts::ED-HTML-1-2：set_text 拒绝静默拍平子元素、set_text_node 精准替换、未知/缺参算子显式报错并保护脚本区, src/services/edRuntime.test.ts::ED-HTML-1-3：拒绝依赖已屏蔽条目的整篇人工编辑时显式返回冲突，不静默覆盖, src/services/edRuntime.test.ts::ED-HTML-2-1：文本节点差异生成 set_text_node 热补丁，结构/脚本/属性变化回退整页重载, src/services/edRuntime.test.ts::ED-HTML-2-2：查找/替换/表格/内联样式纯函数（大小写、全词、唯一片段、行列增删）, src/services/edRuntime.test.ts::ED-HTML-2-3：自包含导出内联图片、CSP 与 binder-integrity sha256 协议，链接/路径校验, src/services/edRuntime.test.ts::ParseMap 源码切片定位与原子 HtmlUdeOp 不重写未改动区注释与脚本, src/services/edRuntime.test.ts::Vault 大资产折叠/展开 100% 字节级往返无损，并拦截悬空 binder-vault://blob/ 句柄, src/services/edRuntime.test.ts::WP-HTML-UDE-OFFICE-04：离线单文件骨架、微组件零外部 CDN，演播切片支持显式标记与自由降级并剥离脚本, src/services/edRuntime.test.ts::独立 HTML 的干净快照重读完整文件，未保存草稿沿用会话内容 |
| BR-ED-DATA-011 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 10b（WP-2.4B-4）：只读预览图表可选中高亮并回传数据源彩框，但无手柄且拖拽不落盘, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 10（WP-2.4B-4）：选中图表显示 8 向手柄，拖动右边手柄仅松手落盘一次, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 11b（WP-2.4B-5）：跨表 Point Mode 补 表名!A1，切回原表保留草稿并提交回原表, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 11c（WP-2.4B-5）：1000 行以上工作表查找命中未加载区域，命中数与全表实际一致, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 11（WP-2.4B-5）：公式 Point Mode 框选插入 B2:C3，F4 对区间整体切换, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 12（WP-2.5）：Ribbon 收敛为 6 常驻 + 3 动态（无审阅），QAT 撤销/重做可见可用, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 13b（WP-2.5B）：粗外侧框线只对四个外边段应用 medium，内部格线不受影响, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 13c（WP-2.5B）：插入汇总行在数据末行下一行写「合计」与 SUBTOTAL(9,…), src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 13d（WP-2.5B）：无上下文对象时动态托盘渲染说明而不是 80px 空白, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 13e（WP-2.5B）：格式刷双击锁定连刷，Esc 取消, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 13（WP-2.5B）：斑马纹单事务批量提交，不再逐行并发 applyXlsxStyle, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 14b（WP-2.5C）：条件格式管理支持改阈值/单条删除并写回会话布局, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 14c（WP-2.5C）：复制为 Markdown 输出格式化展示值而不是原始文本, src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx::组 14（WP-2.5C）：自定义排序弹窗支持多键与表头勾选，一次调用多键排序, src/sheet/sheetCore.test.ts::LayoutIndex 支持 10 万行 O(log N) 坐标互查、四象限冻结与动态列宽调整, src/sheet/sheetCore.test.ts::生成含转义文本、加粗与底色的 SVG |
| BR-ED-DATA-014 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/docxUde/docxUde.test.ts::零 DOM 统一 Schema 完整保留 callout/math/embeddedComponent/horizontalRule/taskList/taskItem 的 blockId |
| BR-ED-DATA-015 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/EditorControls.test.tsx::有转换风险时显示可访问的样式提示 |
| BR-ED-DATA-016 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/ed/captionHelper.test.ts::inserts figure caption BELOW a selected image without deleting the image |
| BR-ED-DATA-017 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/components/prv/pptxP0.test.ts::parses SmartArt drawing1.xml into previewShapes when data1.xml is absent |
| BR-ED-DATA-018 | DATA | ED-EDIT | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md | registered | src/sheet/sheetCore.test.ts::LayoutIndex 支持 10 万行 O(log N) 坐标互查、四象限冻结与动态列宽调整 |
| BR-ENT-VERIFY-001 | VERIFY | CLOUD-GATE | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md | registered | src-tauri/src/ag/turn_runtime.rs::fixed_runtime_gate_denied_never_calls_model_or_tools |
| BR-ENT-STATE-001 | STATE | CLOUD-INVOKE | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md | registered | MISSING |
| BR-ENT-DATA-001 | DATA | CLOUD-INVOKE | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md | registered | src-tauri/src/ent/byok.rs::byok_allowed_false_is_explicit_non_retryable_denial, src-tauri/src/ent/byok.rs::byok_allowed_missing_is_bad_response_not_silent_allow, src-tauri/src/ent/byok.rs::invalid_provider_is_rejected_before_network_and_key_drop, src-tauri/src/ent/byok.rs::provider_whitelist_accepts_known_providers_and_rejects_paths, src-tauri/src/ent/byok.rs::zeroizing_wrapper_clears_secret_buffer |
| BR-ENT-DATA-002 | DATA | CLOUD-GATE | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md | registered | src-tauri/src/ent/commands.rs::projects_only_whitelisted_snapshot_fields, src-tauri/src/ent/commands.rs::rejects_missing_quota_fields_instead_of_faking_zero, src-tauri/src/ent/usage.rs::usage_is_display_only_never_for_gating |
| BR-ENT-DATA-003 | DATA | CLOUD-INVOKE | docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md | registered | src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板 |
| BR-KB-DATA-001 | DATA | KB-RETRIEVE | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md | registered | src-tauri/src/kb/store.rs::delete_is_immediate_and_workspace_scoped, src-tauri/src/kb/store.rs::ingest_requires_source_ref_no_silent_build, src-tauri/src/kb/store.rs::management_listing_is_workspace_scoped |
| BR-KB-DATA-002 | DATA | KB-RETRIEVE | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md | registered | src-tauri/src/ag/local_assets_tools.rs::kb_search_returns_scoped_local_hits_only, src-tauri/src/kb/retrieve.rs::deleted_entries_are_not_recalled, src-tauri/src/kb/retrieve.rs::fts5_bilingual_colloquial_recall_ranking_safety_and_legacy_backfill, src-tauri/src/kb/retrieve.rs::local_retrieve_scoped_traceable_and_empty_on_no_match |
| BR-PRV-DATA-002 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src-tauri/src/doc/table_preview.rs::cell_value_projection, src-tauri/src/doc/table_preview.rs::parse_failure_is_explicit, src-tauri/src/prv/epub.rs::single_source_markdown_exports_epub_through_doc_pipeline, src-tauri/src/prv/mod.rs::export_pipeline_format_matrix, src-tauri/src/prv/mod.rs::office_app_candidates_match_extensions, src-tauri/src/prv/mod.rs::open_external_browser_and_app_allowlist_guard, src-tauri/src/prv/mod.rs::open_external_missing_file_errors, src-tauri/src/prv/mod.rs::render_preview_rejects_unsupported_formats, src/components/prv/PrvToolbar.test.tsx::ED-AUDIT-PHASE0：图片 onError 触发显式错误态，且不再静默停留在就绪态, src/components/prv/PrvToolbar.test.tsx::不等宽分栏保留来源列宽并报告分页边界, src/components/prv/PrvToolbar.test.tsx::体积超过 MAX_DOCX_BYTES 时在字节与响应头两处显式拒绝（PRV_DOCX_TOO_LARGE）, src/components/prv/PrvToolbar.test.tsx::图片格式（png/jpg/webp/svg等）走 mediaSrc 授权并挂载 img.prv-image，支持视图旋转、适应窗口与快捷键缩放, src/services/prvRuntime.test.ts::mediaSrc → prv.media_src 守界 + convertFileSrc 得 asset URL（流式只读，不进内存） |
| BR-PRV-DATA-001 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src/components/prv/PrvToolbar.test.tsx::parseDocxBytesForPreview 识别 OLE2 加密 DOCX 并返回明确错误码, src/components/prv/PrvToolbar.test.tsx::不等宽分栏保留来源列宽并报告分页边界, src/components/prv/PrvToolbar.test.tsx::体积超过 MAX_DOCX_BYTES 时在字节与响应头两处显式拒绝（PRV_DOCX_TOO_LARGE）, src/components/prv/PrvToolbar.test.tsx::图片格式（png/jpg/webp/svg等）走 mediaSrc 授权并挂载 img.prv-image，支持视图旋转、适应窗口与快捷键缩放, src/services/prvRuntime.test.ts::只读硬边界：预览/媒体/导出命令面全为只读或转换，无原地写命令；导出落新文件不改源, src/services/prvRuntime.test.ts::基本行列 + \\r\\n 归一 + 末尾空行剔除 + 文件头 BOM 剥离 |
| BR-PRV-DATA-005 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src-tauri/src/prv/epub.rs::href_encoding_and_modified_time_boundaries, src-tauri/src/prv/epub.rs::mixed_markdown_and_docx_chapters_export_in_order, src-tauri/src/prv/epub.rs::multichapter_spine_nav_order_and_image_isolation, src-tauri/src/prv/mod.rs::export_book_merges_multiple_chapters_into_epub_package |
| BR-PRV-DATA-003 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src-tauri/src/prv/routes.rs::component_asset_respects_directory_and_script_authorization, src-tauri/src/prv/routes.rs::component_session_close_and_workspace_reset_release_grants, src/services/prvRuntime.test.ts::组件预览经受控命令传递相对引用、脚本选择及关闭会话 |
| BR-PRV-DATA-004 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src-tauri/src/prv/routes.rs::html_inspect_tier_decouples_probe_hash_from_doc_scripts_and_resolves_workspace_assets, src-tauri/src/prv/routes.rs::html_zero_trust_defaults_external_to_static_and_invalidates_on_tamper, src/services/prvRuntime.test.ts::setHtmlTrust 通过受控命令登记或撤销工作区 HTML 沙箱脚本信任状态, src/services/prvRuntime.test.ts::独立 HTML 通过受限预览命令发送原文件路径与可选显示投影 |
| BR-PRV-DATA-006 | DATA | PRV-VIEW | docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md | registered | src/components/prv/pptx-parser/vendor/mtx/lzcomp.test.ts::位写入后可被位读取器还原 |
| BR-REF-DATA-001 | DATA | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src-tauri/src/reference/resolve.rs::resolves_anchors_rejects_escape_and_unreachable, src-tauri/src/reference/routes.rs::list_candidates_filters_to_readable_docs, src-tauri/src/reference/routes.rs::resolve_anchor_scopes_rejects_escape_and_unreachable |
| BR-REF-DATA-002 | DATA | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src-tauri/src/reference/inject.rs::build_injection_uses_fresh_content_and_is_traceable, src-tauri/src/reference/routes.rs::build_injection_extracts_plain_text_from_docx_without_upgrading_write_scope, src-tauri/src/reference/routes.rs::build_injection_reads_fresh_content_and_traceable |
| BR-REF-DATA-003 | DATA | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src-tauri/src/ag/reference_runtime.rs::block_ref_context_preserves_selection_range, src-tauri/src/reference/context.rs::block_ref_context_preserves_selection_range, src-tauri/src/reference/context.rs::formats_doc_read_outcomes, src-tauri/src/reference/context.rs::formats_file_snapshot, src-tauri/src/reference/context.rs::formats_url_and_long_text_snapshots, src/components/ag/AgentUI.test.tsx::drop 在 custom MIME 不可见时经 text/plain marker 保底生成引用令牌, src/components/ag/AgentUI.test.tsx::drop 经 drag session 快路径生成引用令牌, src/components/ag/AgentUI.test.tsx::外部 URL 和超过阈值的纯文本粘贴会形成引用令牌, src/components/ag/AgentUI.test.tsx::外部文件拖入生成 file 引用令牌, src/components/ag/AgentUI.test.tsx::支持会话等新 ReferencePayload MIME 进入 Composer, src/services/referencePayload.test.ts::classifies URL and long external paste without catching short text, src/services/referencePayload.test.ts::consumes and clears the session entry after resolve via any channel, src/services/referencePayload.test.ts::detects transfer MIME types across array and DOMStringList-like shapes, src/services/referencePayload.test.ts::normalizes file reference payloads and file:// plain text, src/services/referencePayload.test.ts::resolves via REFERENCE_MIME fast path, src/services/referencePayload.test.ts::returns null for unrelated drag payloads, src/services/referencePayload.test.ts::round-trips payloads through DataTransfer MIME, src/services/referencePayload.test.ts::startReferenceDrag writes all three transfer channels, src/services/referencePayload.test.ts::validates all supported payload kinds |
| BR-REF-DATA-004 | DATA | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src/components/ag/AgentUI.test.tsx::在编辑器内部 drop 时兼容 DOMStringList 形态 DataTransfer.types, src/components/ag/AgentUI.test.tsx::拖入文件树或标签栏文档引用时生成 doc ReferencePayload token, src/components/ag/AgentUI.test.tsx::粘贴编辑器 SelectionRef 时在输入流和草稿区同时生成引用, src/components/ag/AgentUI.test.tsx::纯引用消息可发送，发送时携带 references 与发送后显示 parts, src/components/ag/AgentUI.test.tsx::超过 5 条草稿引用时折叠 chip，但输入流令牌不折叠, src/services/referencePayload.test.ts::serializes reference tokens as inline prompt markers |
| BR-REF-VERIFY-001 | VERIFY | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src-tauri/src/reference/context.rs::located_selection_emits_current_content, src-tauri/src/reference/context.rs::selection_offsets_follow_utf16_semantics_for_non_bmp, src-tauri/src/reference/context.rs::stale_selection_emits_explicit_invalid_prefix_without_current_content, src-tauri/src/reference/inject.rs::verify_fails_closed_on_invalid_anchor, src-tauri/src/reference/routes.rs::verify_anchor_rejects_missing_and_block_undetectable |
| BR-REF-DATA-005 | DATA | REF-INJECT | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md | registered | src-tauri/src/ag/attachments.rs::read_attachment_preview_returns_data_uri_for_staged_and_workspace_images, src-tauri/src/ag/attachments.rs::stage_unstage_and_build_multimodal_user_content_enforces_isolation_and_modality_gate |
| BR-SYS-VERIFY-002 | VERIFY | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/services/systemRuntime.test.ts::F1-layoutAudit: 表格单元格 1.08x 紧排不误报 error，压字 (<1.0x) 仍报错；Callout 容器不与子段落双报；学术封面不误报宋体回退且正文宋体按文档去重为 1 条, src/services/systemRuntime.test.ts::F1-uiAgentBridge: docx_ude_stage 正式提交回传 postEditRevision=liveRevision+1 与 postEditContentHash 对齐，dryRun 保持 liveRevision, src/services/systemRuntime.test.ts::F1-uiAgentBridge: 已打开 BDocx 标签执行 ude_stage 时 baseContentHash 返回 edStore 逻辑哈希而非 UDE doc-v1 哈希, src/services/systemRuntime.test.ts::F2-layoutAudit: 表格 6px 微溢出不误报，真塌陷单表仅报 1 条 error 不刷子格，非溢出表内单格超宽仍报，且表元短文豁免 orphan_line, src/services/systemRuntime.test.ts::F3-pageGeometry: 锚定 .rm-page-gap-gutter 物理边界，短内容封面页返回完整 A4 页高而非 212px 扁条, src/services/systemRuntime.test.ts::collectUiSnapshot 读取工作台投影、标签与纯本地视图辅助态且不写盘, src/services/systemRuntime.test.ts::内置宿主按 dom-pages > docx > flow 优先级注册，且幂等不重复 |
| BR-SYS-DATA-012 | DATA | PRV-VIEW, ED-EDIT | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src-tauri/src/prv/mod.rs::backend_format_capabilities_are_single_source, src/components/ed/EditorControls.test.tsx::FORMAT-CATALOG-01：宿主判定以会话格式优先、扩展名回退，非 rich_doc 会话不归富文本宿主装载, src/components/ed/EditorCore.test.tsx::FORMAT-CATALOG-01：html_file 会话不被隐藏的 TipTap 装载（无第二份投影），rich_doc 会话正常装载, src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板, src/services/systemRuntime.test.ts::格式表自身不变量：扩展名唯一、可编辑必有宿主、不支持必有提示、导出目标均已登记, src/services/systemRuntime.test.ts::格式表自身不变量：扩展名唯一、可编辑必有宿主、不支持必有提示、导出目标均已登记, src/services/systemRuntime.test.ts::草稿后缀与清单登记覆盖只读默认, src/services/systemRuntime.test.ts::预览分流与可编辑计数共用同一张表, src/services/systemRuntime.test.ts::默认打开表面与既有行为逐项一致（防漂移） |
| BR-SYS-DATA-013 | DATA | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/components/shell/ShellComponents.test.tsx::clean close: inspects via sys.inspect_close, flushes, and lets the internal re-close proceed unblocked |
| BR-SYS-DATA-014 | DATA | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/store/themeStore.test.ts::设置偏好后读取一致，且解析主题不改变偏好 |
| BR-SYS-STATE-010 | STATE | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/services/systemRuntime.test.ts::非激活文档 dirty 也应被判定为有未保存修改 |
| BR-SYS-DATA-016 | DATA | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/components/settings/SettingsPlaceholders.test.tsx::SettingCard 渲染标题、说明、徽标与内容 |
| BR-SYS-STATE-011 | STATE | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板 |
| BR-SYS-DATA-017 | DATA | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md | registered | src/components/shell/ShellComponents.test.tsx::clean close: inspects via sys.inspect_close, flushes, and lets the internal re-close proceed unblocked, src/shell/FloatingAgentApp.test.tsx::挂载时启动浮窗桥接与拖拽桥接，并以 floating 模式渲染 AgentPanel |
| BR-SYS-STATE-007 | STATE | AG-TURN, IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ag/capability_runtime.rs::owned_port_cancel_and_timeout_preserve_late_real_proposal_without_replay_or_terminal_rewrite, src-tauri/src/ag/tool_exec.rs::read_deadline_cancellation_and_late_results_do_not_become_success, src-tauri/src/ag/turn.rs::clarification_is_non_terminal_and_cancelable, src-tauri/src/ag/turn.rs::tool_and_decision_paths_resume_assembling_without_completing, src-tauri/src/ag/turn_control.rs::bounded_async_wait_handles_ready_timeout_disconnect_and_notify_cancel, src-tauri/src/ag/turn_control.rs::cancelling_parked_clarification_removes_resume_identity_and_returns_task_run, src-tauri/src/ag/turn_control.rs::clarification_keeps_a_monotonic_edit_target_set_without_creating_task_run, src-tauri/src/ag/turn_control.rs::clarification_resume_claims_same_turn_once_and_rejects_identity_drift, src-tauri/src/ag/turn_control.rs::simple_clarification_resumes_same_turn_without_task_run, src-tauri/src/ag/turn_events.rs::append_only_sequence_filters_internal_events_and_freezes_after_terminal, src-tauri/src/ag/turn_runtime.rs::context_response_rejects_wrong_identity_duplicate_cancelled_and_late_delivery, src-tauri/src/ag/turn_runtime.rs::fixed_runtime_duplicate_tool_identity_never_reexecutes_or_partially_runs_batch, src/components/ag/AgentUI.test.tsx::clears only matching request identity and never a replacement action object, src/components/ag/AgentUI.test.tsx::does not leak old errors into the new request and permits a failed request retry, src/components/ag/AgentUI.test.tsx::keeps successor request and action when the old submission finishes, src/components/ag/AgentUI.test.tsx::writes a delayed resource receipt only to the originating session, src/components/ag/AgentUI.test.tsx::确认建档清空 pendingDecision 且仅剩异步 DiffCard 或回合已终态时，不锁死 Composer, src/components/ag/AgentUI.test.tsx::长资源操作清单放入独立滚动区，操作按钮保持在卡片底部, src/services/agRuntime.test.ts::bounds decision submission and does not replay or resume after a late response, src/services/agRuntime.test.ts::context requests cannot cross session or survive a terminal event, src/services/agRuntime.test.ts::does not clear another request or action on a late resolved and terminal event, src/services/agRuntime.test.ts::does not resume into another workspace when a decision response arrives late, src/services/agRuntime.test.ts::marks continuation failure after committed resolution instead of reporting an unsubmitted decision, src/services/agRuntime.test.ts::releases the submission lock after rejection without discarding the pending request, src/services/agRuntime.test.ts::serializes a decision submission and preserves A to B across a session switch, src/services/agRuntime.test.ts::启动错误单独持久化，保持未完成且不进入下轮模型历史, src/services/agRuntime.test.ts::旧错误缓存从原事件恢复失败正文，去重且忽略跨回合及终态后片段，不恢复执行权, src/services/agRuntime.test.ts::重启将 failure 恢复到未完成提示，保持 assistant 正文原样且不自动续跑 |
| BR-SYS-STATE-008 | STATE | AG-TURN, DE-DIFF | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ag/plan_tools.rs::update_plan_validates_tracks_revisions_and_projects_route_steps, src-tauri/src/ag/task.rs::decision_cancel_is_idempotent_and_rejects_conflicting_outcome, src-tauri/src/ag/task.rs::decision_request_drives_waiting_confirm_and_resolution, src-tauri/src/ag/task.rs::new_goal_interrupts_non_terminal_task_run_before_reprojection, src-tauri/src/ag/task.rs::partial_turn_keeps_task_run_active, src-tauri/src/ag/task.rs::resume_allows_verified_anchors_without_preview_chunks, src-tauri/src/ag/task.rs::route_projection_boundary_keeps_simple_turns_empty, src-tauri/src/ag/task.rs::scope_decision_appends_frozen_targets_only_on_confirm, src-tauri/src/ag/task.rs::simple_turn_inputs_do_not_persist_task_run, src-tauri/src/ag/task.rs::stale_active_runs_become_interrupted_on_startup, src-tauri/src/ag/task.rs::task_level_product_rejects_implicit_reuse_and_creates_after_terminal, src-tauri/src/ag/task.rs::turn_cancellation_resolves_pending_decision_request, src-tauri/src/ag/task.rs::turn_links_to_task_run, src-tauri/src/ag/task.rs::verified_anchors_are_scoped_deduped_and_capped, src-tauri/src/ag/task_runtime.rs::create_empty_docx_decision_confirm_authorizes_target_for_immediate_docx_edit, src-tauri/src/ag/task_runtime.rs::scope_decision_route_freezes_normalized_existing_workspace_targets, src-tauri/src/ag/task_runtime.rs::started_turn_failure_settles_task_run, src-tauri/src/ag/turn_control.rs::simple_clarification_resumes_same_turn_without_task_run, src/components/ag/AgentUI.test.tsx::TaskRunDock 在存在 update_plan 结构化步骤时按计划步骤（6/6）计进度，不与工具调用数（15）混算, src/components/ag/AgentUI.test.tsx::Wave 3 F4：当 run.candidateSteps 被空路线清空时，TaskRunDock 从 taskPlans 兜底展示 6/6 而非 24/24, src/components/ag/AgentUI.test.tsx::Wave 5 F6：非计划任务已完成时即使存在自愈恢复的失败工具步或残留候选步，终态进度收敛为 100% 且保留明细状态, src/components/ag/AgentUI.test.tsx::labels automatic decision continuation as core evidence rather than a user click, src/components/ag/AgentUI.test.tsx::renders an explicit resume button, passes taskRunId, and never auto-resumes on mount, src/services/agRuntime.test.ts::attaches a continuation message to the active TaskRun, src/services/agRuntime.test.ts::auto-continues a partial TaskRun without a diff acceptance or user continue, src/services/agRuntime.test.ts::blocks manual startTurn while a decision is pending, src/services/agRuntime.test.ts::confirm resumes the parked AgentTurn, src/services/agRuntime.test.ts::createEmpty docx confirmation opens blank docx, updates activeTarget, and resumes ag_start_turn ready for docx_edit, src/services/agRuntime.test.ts::does not fabricate continuation turns for historical decisions, src/services/agRuntime.test.ts::fetches session task runs and hydrates store, src/services/agRuntime.test.ts::keeps previous projection when query fails, src/services/agRuntime.test.ts::parks a pending decision as a nonterminal wait, src/services/agRuntime.test.ts::projects task plans per session, src/services/agRuntime.test.ts::refreshes session plans from latest run, src/services/agRuntime.test.ts::resolves a historical pending decision without fabricating an AgentTurn, src/services/agRuntime.test.ts::resumes the original turn identity and clears the decision on resolution, src/services/agRuntime.test.ts::serializes a decision submission and preserves A to B across a session switch, src/services/deRuntime.test.ts::background pending 卡（无 LogicalState 基准）不参与失效, src/services/deRuntime.test.ts::不同文档的 pending 卡互不影响, src/services/deRuntime.test.ts::后续 Proposal 基准推进使同文档旧 pending 卡失效（document_revision_advanced）, src/services/deRuntime.test.ts::并行同基准 pending 卡不失效（不构成基准推进） |
| BR-SYS-DATA-007 | DATA | REF-INJECT, AST-MEMORY | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ast/store.rs::manageable_listing_serves_explicit_selection, src-tauri/src/reference/context.rs::file_external_content_is_capped, src-tauri/src/reference/context.rs::file_payload_injects_external_content_when_read, src-tauri/src/reference/context.rs::file_payload_without_content_stays_metadata_only, src/services/referencePayload.test.ts::constructs memory reference and routes through insert bus, src/services/referencePayload.test.ts::keeps external read content on file reference (data-only) |
| BR-SYS-DATA-008 | DATA | AG-TURN, AG-TOOL, ED-EDIT, DE-DIFF | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ag/tool_exec.rs::evidence_ledger_is_derived_from_runtime_context_and_successful_readonly_tools, src-tauri/src/ag/turn_runtime.rs::agent_context_facts_fail_closed_on_logical_state_drift, src-tauri/src/ag/turn_runtime.rs::context_v2_preview_facts_are_derived_and_bounded, src-tauri/src/ag/turn_runtime.rs::context_v2_strict_identity_availability_and_version_dispatch, src/services/agRuntime.test.ts::freezes LogicalState session facts, explicit selection, and proposal state without document body, src/services/agRuntime.test.ts::projects previewed cards as facts and omits queued previews |
| BR-SYS-DATA-002 | DATA | DATA-MIGRATE | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/types/mod.rs::diff_projection_serializes_complete_shared_contract, src-tauri/src/types/mod.rs::diff_status_enum_set_is_single_source, src-tauri/src/types/mod.rs::reference_payload_file_serde_roundtrip, src-tauri/src/types/mod.rs::reference_payload_serde_roundtrip, src-tauri/src/types/mod.rs::shared_structs_serde_roundtrip |
| BR-SYS-PERSIST-001 | PERSIST | DATA-MIGRATE | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ag/target_set.rs::task_run_targets_persist_monotonically_with_provenance, src-tauri/src/db/mod.rs::control_state_survives_restart, src-tauri/src/db/mod.rs::migration_is_monotonic_and_idempotent, src-tauri/src/db/mod.rs::migration_v20_accepts_identical_rows, src-tauri/src/db/mod.rs::migration_v20_preserves_real_seven_column_events_from_v18_and_v19, src-tauri/src/db/mod.rs::migration_v20_rolls_back_missing_identity_and_conflicting_facts, src-tauri/src/db/mod.rs::migration_v21_adds_page_setup_json_column_to_ed_session_snapshots, src-tauri/src/db/mod.rs::migration_v31_adds_session_checkpoints_and_fork_lineage, src-tauri/src/db/mod.rs::migration_v32_adds_session_memory_entries, src-tauri/src/db/mod.rs::migration_v33_adds_workspace_removed_from_recent, src-tauri/src/db/mod.rs::open_and_migrate_enables_wal_and_concurrency_pragmas |
| BR-SYS-DATA-009 | DATA | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ipc/ui_bridge.rs::ui_bridge_request_clamps_timeout_and_roundtrips_json, src/services/systemRuntime.test.ts::F1-layoutAudit: 表格单元格 1.08x 紧排不误报 error，压字 (<1.0x) 仍报错；Callout 容器不与子段落双报；学术封面不误报宋体回退且正文宋体按文档去重为 1 条, src/services/systemRuntime.test.ts::F1-uiAgentBridge: docx_ude_stage 正式提交回传 postEditRevision=liveRevision+1 与 postEditContentHash 对齐，dryRun 保持 liveRevision, src/services/systemRuntime.test.ts::F1-uiAgentBridge: 已打开 BDocx 标签执行 ude_stage 时 baseContentHash 返回 edStore 逻辑哈希而非 UDE doc-v1 哈希, src/services/systemRuntime.test.ts::F2-layoutAudit: 表格 6px 微溢出不误报，真塌陷单表仅报 1 条 error 不刷子格，非溢出表内单格超宽仍报，且表元短文豁免 orphan_line, src/services/systemRuntime.test.ts::F3-pageGeometry: 锚定 .rm-page-gap-gutter 物理边界，短内容封面页返回完整 A4 页高而非 212px 扁条, src/services/systemRuntime.test.ts::collectUiSnapshot 读取工作台投影、标签与纯本地视图辅助态且不写盘, src/services/systemRuntime.test.ts::内置宿主按 dom-pages > docx > flow 优先级注册，且幂等不重复 |
| BR-SYS-DATA-010 | DATA | SYS-ACTION-BUS | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/action_engine/registry.rs::registry_rejects_duplicates_and_tracks_ui_mounted_availability, src-tauri/src/action_engine/spec.rs::action_spec_roundtrip_and_schema_validation_reports_field_level_errors, src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks |
| BR-SYS-DATA-011 | DATA | REF-INJECT, AG-TURN | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md | registered | src-tauri/src/ag/attachments.rs::stage_unstage_and_build_multimodal_user_content_enforces_isolation_and_modality_gate |
| BR-SYS-DATA-003 | DATA | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/ipc/agent_float.rs::float_routes_cover_detach_move_focus_drag_redock_and_close_lifecycle, src-tauri/src/ipc/mod.rs::unregistered_command_rejected_with_unified_error, src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc, src-tauri/src/ipc/system_tests.rs::dispatch_registry_and_route_table_are_bijective, src-tauri/src/ipc/system_tests.rs::rejected_diff_keeps_disk_and_reopen_unchanged_through_tauri_ipc, src-tauri/src/ipc/system_tests.rs::sys_rust_base_modules_respect_x_forbid_003_ratchet, src/services/fontService.test.ts::listLocalFonts → fonts.list_fonts，返回族名数组, src/services/systemRuntime.test.ts::X-FORBID-003 前端类型层棘轮守卫：src/types 禁止新增对业务 store/services/components 的反向依赖, src/services/systemRuntime.test.ts::X-SEQ-002 守卫：UI 组件禁止直调 invoke('dispatch')，且直调 invoke 仅限受控调试白名单 |
| BR-SYS-OBS-002 | OBS | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/ipc/mod.rs::ipc_error_has_four_fields_and_roundtrips |
| BR-SYS-STATE-002 | STATE | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/ipc/mod.rs::ag_turn_event_serializes_with_type_tag_and_has_terminal_states, src-tauri/src/ipc/mod.rs::stream_event_has_three_terminal_states_and_correlated_chunks |
| BR-SYS-STATE-003 | STATE | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/sm_events.rs::payload_contract_fields_and_segment_skip, src-tauri/tests/sm_broadcast.rs::de01_terminal_broadcast_roundtrip |
| BR-SYS-STATE-009 | STATE | SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/ipc/offscreen_renderer.rs::offscreen_hub_propagates_active_trace_id_to_ready_and_closed_lifecycle_events, src-tauri/src/ipc/ui_bridge.rs::hub_cancel_all_clears_all_turns_for_workspace_switch, src-tauri/src/ipc/ui_bridge.rs::hub_cancel_turn_invalidates_pending_and_drops_late_response_with_zero_side_effect, src-tauri/src/ipc/ui_bridge.rs::hub_delivers_matched_response_and_rejects_turn_mismatch, src-tauri/src/ipc/ui_bridge.rs::ui_bridge_response_log_level_downgrades_expected_offscreen_handoff_to_info, src-tauri/tests/sm_broadcast.rs::ui_bridge_cancel_broadcasts_and_drops_late_response, src-tauri/tests/sm_broadcast.rs::ui_bridge_tauri_event_roundtrip_end_to_end, src/services/systemRuntime.test.ts::F1-uiAgentBridge: docx_ude_stage 正式提交回传 postEditRevision=liveRevision+1 与 postEditContentHash 对齐，dryRun 保持 liveRevision, src/services/systemRuntime.test.ts::F1-uiAgentBridge: 已打开 BDocx 标签执行 ude_stage 时 baseContentHash 返回 edStore 逻辑哈希而非 UDE doc-v1 哈希, src/services/systemRuntime.test.ts::collectUiSnapshot 读取工作台投影、标签与纯本地视图辅助态且不写盘 |
| BR-SYS-VERIFY-003 | VERIFY | SYS-ACTION-BUS | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/action_engine/handles.rs::s0_read_handle_query_db_physically_blocks_writes_and_restores_writable_state, src-tauri/src/action_engine/handles.rs::s1_mutate_local_assets_db_allows_assets_and_physically_blocks_control_tables, src-tauri/src/action_engine/handles.rs::s1_reversible_handle_forbids_overwriting_existing_files_and_escapes, src-tauri/src/action_engine/registry.rs::registry_rejects_duplicates_and_tracks_ui_mounted_availability, src-tauri/tests/sm_broadcast.rs::action_engine_v2_end_to_end_red_team_and_nfr_benchmarks, src/services/systemRuntime.test.ts::UiCommandRegistry 采集挂载动作与 DOM 锚点并经 sys_sync_ui_action_availability 同步后端 |
| BR-SYS-OBS-003 | OBS | SYS-ACTION-BUS | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src/services/binderEvents.test.ts::带载荷事件派发给订阅者，取消订阅后不再收到 |
| BR-SYS-DATA-012 | DATA | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src-tauri/src/prv/mod.rs::backend_format_capabilities_are_single_source, src/components/ed/EditorControls.test.tsx::FORMAT-CATALOG-01：宿主判定以会话格式优先、扩展名回退，非 rich_doc 会话不归富文本宿主装载, src/components/ed/EditorCore.test.tsx::FORMAT-CATALOG-01：html_file 会话不被隐藏的 TipTap 装载（无第二份投影），rich_doc 会话正常装载, src/components/settings/SettingsModal.test.tsx::默认进入「模型与密钥」并嵌入真实 ModelConfig 面板, src/services/systemRuntime.test.ts::格式表自身不变量：扩展名唯一、可编辑必有宿主、不支持必有提示、导出目标均已登记, src/services/systemRuntime.test.ts::格式表自身不变量：扩展名唯一、可编辑必有宿主、不支持必有提示、导出目标均已登记, src/services/systemRuntime.test.ts::草稿后缀与清单登记覆盖只读默认, src/services/systemRuntime.test.ts::预览分流与可编辑计数共用同一张表, src/services/systemRuntime.test.ts::默认打开表面与既有行为逐项一致（防漂移） |
| BR-SYS-DATA-015 | DATA | IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md | registered | src/services/systemRuntime.test.ts::非激活文档 dirty 也应被判定为有未保存修改 |
| BR-SYS-STATE-001 | STATE | CLOUD-AUTH | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md | registered | src-tauri/src/session/mod.rs::session_lifecycle_and_unauthenticated_rejects_invoke |
| BR-SYS-VERIFY-001 | VERIFY | CLOUD-GATE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md | registered | src-tauri/src/session/mod.rs::gate_is_hard_gate_no_bypass_to_invoking |
| BR-SYS-DATA-001 | DATA | CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md | registered | src-tauri/src/session/mod.rs::only_gate_passed_authorizes_invoke |
| BR-SYS-DATA-004 | DATA | CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md | registered | MISSING |
| BR-SYS-OBS-001 | OBS | CLOUD-AUTH, CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md | registered | MISSING |
| BR-SYS-STATE-004 | STATE | APP-CLOSE | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md | registered | src/components/shell/ShellComponents.test.tsx::Cmd+Q/Dock 的后端退出事件也进入同一决策入口，不直接关闭窗口, src/components/shell/ShellComponents.test.tsx::awaitingDecision：未选择前确认按钮禁用, src/components/shell/ShellComponents.test.tsx::clean close: inspects via sys.inspect_close, flushes, and lets the internal re-close proceed unblocked, src/components/shell/ShellComponents.test.tsx::closing 态不渲染（已进入实际关闭流程，不应再打断）, src/components/shell/ShellComponents.test.tsx::idle 态不渲染, src/components/shell/ShellComponents.test.tsx::residual pending diff: does not close the window, enters awaitingDecision instead, src/components/shell/ShellComponents.test.tsx::冲突失败保留在提示中并可展开查看，不伪装成功且向 devTrace 上报 save_all.failed, src/components/shell/ShellComponents.test.tsx::取消按钮调用 cancelClose, src/components/shell/ShellComponents.test.tsx::只有未保存文件、无 diff 时不展示 AI 修改分区, src/components/shell/ShellComponents.test.tsx::拒绝全部 + 放弃修改 → 提交 rejectAllAndDiscard |
| BR-SYS-STATE-006 | STATE | APP-CLOSE | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md | registered | src/services/systemRuntime.test.ts::不查询清点、不等待裁决，直接 flush 并关窗 |
| BR-SYS-STATE-005 | STATE | APP-CLOSE | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md | registered | src-tauri/src/de/lifecycle.rs::sweep_abnormal_exit_expires_pending_and_discards_unsaved_effect, src-tauri/src/de/lifecycle.rs::sweep_abnormal_exit_is_noop_when_clean, src-tauri/src/de/lifecycle.rs::sweep_all_workspaces_on_startup_isolates_per_workspace |
| BR-SYS-DATA-005 | DATA | APP-CLOSE | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md | registered | src-tauri/src/db/mod.rs::migration_v10_backfills_effect_status_from_legacy_rows, src-tauri/src/de/lifecycle.rs::discard_dirty_sessions_uses_caller_supplied_terminal_reason |
| BR-SYS-DATA-006 | DATA | AG-TOOL | docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md | registered | src-tauri/src/ag/bdocx_capabilities.rs::bundled_manifest_is_valid_versioned_and_matches_doc_tiers, src-tauri/src/ag/bdocx_capabilities.rs::prompt_projection_uses_real_mark_names_and_discloses_limits, src-tauri/src/ag/bdocx_capabilities.rs::propose_edit_schema_has_conditional_block_style_table_and_image_shapes, src-tauri/src/ag/bdocx_capabilities.rs::table_shape_validation_is_manifest_driven_and_strict |
| BR-TPL-DATA-001 | DATA | TPL-FLOW | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md | registered | src-tauri/src/ag/local_assets_tools.rs::list_and_load_template_enforce_workspace_isolation, src-tauri/src/tpl/template.rs::failure_leaves_no_half_product, src-tauri/src/tpl/template.rs::instantiation_renders_and_writes_atomically, src-tauri/src/tpl/template.rs::templates_are_workspace_scoped |
| BR-TPL-STATE-001 | STATE | TPL-FLOW | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md | registered | src-tauri/src/tpl/workflow.rs::confirm_gated_lifecycle_and_abort, src-tauri/src/tpl/workflow.rs::failure_does_not_silently_skip_and_terminals_frozen, src-tauri/src/tpl/workflow.rs::run_persistence_recovers_non_terminal_only |
| BR-WS-DATA-001 | DATA | WS-FS | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/ipc/system_tests.rs::agent_create_save_creates_file_and_parent_dir, src-tauri/src/workspace/fileops.rs::create_folder_is_idempotent_and_rejects_file_conflict, src-tauri/src/workspace/fileops.rs::create_rejects_existing_and_makes_parent, src-tauri/src/workspace/fileops.rs::delete_folder_two_tier_semantics, src-tauri/src/workspace/fileops.rs::delete_removes_and_rejects_missing, src-tauri/src/workspace/fileops.rs::rename_moves_and_rejects_conflicts, src-tauri/src/workspace/listing.rs::bdocx_suffix_and_rename_conserve_native_vs_bdocx_identity, src-tauri/src/workspace/listing.rs::cleanup_bdocx_under_removes_deleted_prefix_paths, src-tauri/src/workspace/listing.rs::lists_bdocx_identity_from_draft_name_or_manifest, src-tauri/src/workspace/listing.rs::lists_files_and_dirs_including_empty_skipping_hidden, src-tauri/src/workspace/listing.rs::lists_project_image_candidates_without_hidden_or_symlink_entries, src-tauri/src/workspace/listing.rs::missing_root_returns_unified_error, src-tauri/src/workspace/listing.rs::search_matches_lines_case_insensitive_skipping_hidden, src-tauri/src/workspace/mod.rs::escaping_paths_rejected_with_unified_error, src-tauri/src/workspace/mod.rs::in_bounds_paths_resolve_under_root, src-tauri/src/workspace/mod.rs::resolve_doc_via_docref_enforces_boundary, src-tauri/src/workspace/mod.rs::symlink_escaping_workspace_is_rejected, src/components/ws/WorkspaceUI.test.tsx::空白区右键汇聚 fileTree.empty：新建文件/新建文件夹/刷新，刷新复用 loadDocs, src/components/ws/WorkspaceUI.test.tsx::首次创建 EditDraft 时刷新工作区列表并打开编辑器；已存在 EditDraft 与会话时直接激活标签不重复打开, src/services/workspaceRuntime.test.ts::createFolder 构造 ws.create_folder 信封并回 rel_path, src/services/workspaceRuntime.test.ts::deleteFolder 构造 ws.delete_folder 信封并透传 mode（两级语义） |
| BR-WS-OBS-001 | OBS | WS-FS | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc, src-tauri/src/ipc/system_tests.rs::agent_create_save_refuses_externally_created_target, src-tauri/src/workspace/routes.rs::save_guard_rejects_external_change_until_override, src/services/edRuntime.test.ts::保存成功 → setBaseline 刷新基线；saved 态由 SM-WS-01 广播投影, src/services/workspaceRuntime.test.ts::saveDoc 传递加载基线与显式覆盖标志，供后端保存前冲突保护 |
| BR-WS-DATA-005 | DATA | WS-FS | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/workspace/book.rs::book_read_save_route_roundtrip_is_atomic_and_rejects_bad_manifest, src-tauri/src/workspace/book.rs::manifest_read_rejects_invalid_json_missing_field_and_schema, src-tauri/src/workspace/book.rs::manifest_roundtrip_and_validation, src-tauri/src/workspace/book.rs::manifest_validation_rejects_absolute_and_traversal_chapter_paths |
| BR-WS-STATE-001 | STATE | WS-DIFF-APPLY | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/workspace/diff_apply.rs::accepted_applies_writes_file_and_one_node, src-tauri/src/workspace/diff_apply.rs::current_status_reads_persisted_state, src-tauri/src/workspace/diff_apply.rs::list_pending_diffs_filters_and_orders, src-tauri/src/workspace/diff_apply.rs::rejected_and_expired_do_not_write_file_or_node, src-tauri/src/workspace/diff_apply.rs::sm_ws02_matrix, src/services/deRuntime.test.ts::applyWsApplyState 投影落盘机：Applying→applying，Applied→accepted，Discarded 不覆盖 |
| BR-WS-DATA-002 | DATA | WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/ag/doc_review_tools.rs::read_doc_history_lists_previews_and_blocks_cross_document_entry_id, src-tauri/src/workspace/timeline.rs::save_node_recorded_only_when_content_changed, src-tauri/src/workspace/timeline.rs::timeline_kind_seq_and_rename_migration, src-tauri/src/workspace/timeline.rs::version_seq_monotonic_no_reuse, src/components/ws/WorkspaceUI.test.tsx::按日期分组展示可读标签、当前徽标，并支持当前文档/工作区视角切换 |
| BR-WS-STATE-002 | STATE | WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/workspace/timeline.rs::sm_ws03_restore_matrix, src-tauri/src/workspace/timeline.rs::snapshot_store_preview_and_guards, src/components/ws/WorkspaceUI.test.tsx::按日期分组展示可读标签、当前徽标，并支持当前文档/工作区视角切换 |
| BR-WS-PERSIST-002 | PERSIST | DATA-MIGRATE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/db/mod.rs::migration_v33_adds_workspace_removed_from_recent, src-tauri/src/workspace/lifecycle.rs::active_workspace_survives_restart, src-tauri/src/workspace/lifecycle.rs::purge_binder_metadata_removes_only_binder_dir, src-tauri/src/workspace/lifecycle.rs::purge_workspace_deletes_target_scoped_rows_and_keeps_siblings, src-tauri/src/workspace/lifecycle.rs::remove_from_recent_hides_list_but_keeps_history_and_reopen_restores, src-tauri/src/workspace/lifecycle.rs::single_active_invariant, src/components/ws/WorkspaceUI.test.tsx::默认从最近列表软移除（hide）并关闭弹窗 |
| BR-WS-PERSIST-001 | PERSIST | WS-SAVE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/ipc/system_tests.rs::accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc, src-tauri/src/ipc/system_tests.rs::agent_create_save_creates_file_and_parent_dir, src-tauri/src/ipc/system_tests.rs::rejected_diff_keeps_disk_and_reopen_unchanged_through_tauri_ipc, src-tauri/src/workspace/save.rs::atomic_save_writes_and_returns_baseline, src-tauri/src/workspace/save.rs::sm_ws01_transition_matrix |
| BR-WS-DATA-004 | DATA | WS-SAVE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md | registered | src-tauri/src/workspace/listing.rs::xlsx_manifest_identity_distinguishes_originals_and_tracks_rename_and_delete, src-tauri/src/workspace/save.rs::binary_save_enforces_exclusive_create_conflict_idempotency_and_original_protection |
| BR-WS-STATE-003 | STATE | WS-OPERATION | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src-tauri/src/ag/capability_runtime.rs::owned_port_resource_scan_does_not_block_cancel_or_timeout_terminal_persistence, src-tauri/src/workspace/operation.rs::baseline_drift_expires_plan_with_zero_disk_mutation, src-tauri/src/workspace/operation.rs::create_document_rejection_requires_resource_disk_and_logical_guard, src-tauri/src/workspace/operation.rs::plan_freezes_real_baseline_and_execute_requires_bound_resolved_decision, src-tauri/src/workspace/operation.rs::shared_execution_releases_database_during_io_and_claims_once, src-tauri/src/workspace/operation.rs::sm_ws04_forbids_skipping_confirmation_and_revalidation, src-tauri/src/workspace/routes.rs::cancelled_empty_txt_decision_leaves_no_file, src-tauri/src/workspace/routes.rs::explicit_empty_doc_plan_creates_valid_md_html_and_docx_without_bundle, src-tauri/src/workspace/routes.rs::explicit_empty_txt_plan_waits_for_confirmation_then_creates_zero_bytes, src-tauri/src/workspace/routes.rs::prepared_resource_route_rechecks_identity_and_current_db_without_rescanning, src/services/agRuntime.test.ts::workspace operation confirmation returns receipt and refreshes the file tree |
| BR-WS-DATA-003 | DATA | WS-OPERATION, WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src-tauri/src/workspace/operation.rs::batch_failure_stops_and_reverse_compensates_completed_items, src-tauri/src/workspace/operation.rs::create_document_rejection_requires_resource_disk_and_logical_guard, src-tauri/src/workspace/operation.rs::folder_plan_reports_real_recursive_impact_count, src-tauri/src/workspace/operation.rs::manual_restore_recovers_deleted_draft_rejects_conflict_and_touches_zero_ag_tables, src-tauri/src/workspace/operation.rs::persisted_plan_keeps_frozen_items_and_binds_one_decision, src-tauri/src/workspace/operation.rs::plan_freezes_real_baseline_and_execute_requires_bound_resolved_decision, src-tauri/src/workspace/operation.rs::workspace_timeline_restore_builds_a_new_reverse_plan_intent, src-tauri/src/workspace/routes.rs::cancelled_empty_txt_decision_leaves_no_file, src-tauri/src/workspace/routes.rs::explicit_empty_doc_plan_creates_valid_md_html_and_docx_without_bundle, src-tauri/src/workspace/routes.rs::explicit_empty_txt_plan_waits_for_confirmation_then_creates_zero_bytes, src-tauri/src/workspace/routes.rs::prepared_resource_route_rechecks_identity_and_current_db_without_rescanning, src/components/ws/WorkspaceUI.test.tsx::按日期分组展示可读标签、当前徽标，并支持当前文档/工作区视角切换, src/services/agRuntime.test.ts::create document confirmation opens the real file before projecting its initial content diff |
| BR-WS-OBS-002 | OBS | WS-OPERATION, AG-TURN | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src-tauri/src/workspace/operation.rs::plan_freezes_real_baseline_and_execute_requires_bound_resolved_decision, src-tauri/src/workspace/routes.rs::explicit_empty_doc_plan_creates_valid_md_html_and_docx_without_bundle, src-tauri/src/workspace/routes.rs::explicit_empty_txt_plan_waits_for_confirmation_then_creates_zero_bytes, src-tauri/src/workspace/routes.rs::prepared_resource_route_rechecks_identity_and_current_db_without_rescanning, src/services/agRuntime.test.ts::workspace operation confirmation returns receipt and refreshes the file tree |
| BR-WS-PERSIST-003 | PERSIST | WS-OPERATION, WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src-tauri/src/workspace/operation.rs::baseline_drift_expires_plan_with_zero_disk_mutation, src-tauri/src/workspace/operation.rs::batch_failure_stops_and_reverse_compensates_completed_items, src-tauri/src/workspace/operation.rs::create_document_open_failure_compensates_disk_and_bundle_atomically, src-tauri/src/workspace/operation.rs::create_document_rejection_requires_resource_disk_and_logical_guard, src-tauri/src/workspace/operation.rs::manual_restore_recovers_deleted_draft_rejects_conflict_and_touches_zero_ag_tables, src-tauri/src/workspace/operation.rs::restart_interrupts_nonterminal_plans_without_resuming_execution, src-tauri/src/workspace/operation.rs::restart_materializes_persisted_item_progress_as_interrupted_recovery_input, src-tauri/src/workspace/operation.rs::shared_execution_releases_database_during_io_and_claims_once, src-tauri/src/workspace/operation.rs::sm_ws04_forbids_skipping_confirmation_and_revalidation, src-tauri/src/workspace/operation.rs::workspace_timeline_restore_builds_a_new_reverse_plan_intent, src/services/agRuntime.test.ts::create document confirmation opens the real file before projecting its initial content diff |
| BR-WS-STATE-009 | STATE | WS-FS, WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src-tauri/src/workspace/operation.rs::manual_delete_blocks_dirty_and_writes_recoverable_entry, src-tauri/src/workspace/operation.rs::manual_rename_blocks_dirty_and_invalidates_affected_diffs, src-tauri/src/workspace/operation.rs::manual_restore_recovers_deleted_draft_rejects_conflict_and_touches_zero_ag_tables |
| BR-WS-STATE-010 | STATE | WS-FS | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md | registered | src/services/workspaceService.switch.test.ts::成功后投影新活动工作区 |

### 跨模块约束表（X-INDEX）

| constraint_id | 摘要 | 涉及模块 | 链路影响 | 来源文档 |
| --- | --- | --- | --- | --- |
| X-FORBID-008 | 三态单向数据流——显示态不得直接或间接修改逻辑态持有者（ProseMirror doc / edStore.content 等），逻辑态的修改必须经受控接口（X-FORBID-005）；已有 LogicalState 向 DiskState 的转换只能由保存动作触发。无 LogicalState 的 PendingDiff 仅可按 BR-CORE-STATE-002 在用户接受后经 WS-DIFF-APPLY 原子落盘 | ALL（SYS, WS, ED, DE, AG, CBT, DOC, PRV, REF, AST, KB, TPL, ACCT, ENT） | IPC-CALL, ED-EDIT, ED-DECOR, DE-DIFF, WS-FS, WS-SAVE, WS-DIFF-APPLY, WS-TIMELINE, AG-TURN, AG-ASSIST, AG-TOOL, CBT-BUILD, DOC-CONVERT | docs/00_core/A-CORE-C-T-01_三态模型.md |
| X-FORBID-009 | AI 生成内容默认属于"逻辑态候选（LogicalCandidate）"；存在 LogicalState 时候选须经 DE/ED 受控预览或打开迁移进入 LogicalState，显式接受或对仍有效 pending 卡保存都会裁决；不存在 LogicalState 时候选保持 DiffCard 挂载，只有用户接受才可经 WS-DIFF-APPLY 写入 DiskState。AI 产出不得绕过三分流受控路径直写逻辑态持有者或磁盘 | DE, AG, ED, CBT | DE-DIFF, AG-TURN, AG-ASSIST, ED-EDIT, CBT-BUILD | docs/00_core/A-CORE-C-T-01_三态模型.md |
| X-FORBID-006 | AG 及其工具调用不得绕过两条唯一写路径：文档内容修改必须经 SM-AG-02 propose_edit→DE 内容 Diff 裁决→WS 保存/落盘；工作区资源操作必须经 WorkspaceOperationPlan→DecisionRequest 前置裁决→WS 重验并直接修改 DiskState。资源操作不得生成 DiffCard，内容 Diff 不得创建、删除、重命名或移动资源；CreateDocumentBundle 只在资源创建完成后把初始内容接入普通 Diff | AG, DE, ED, WS, REF, SYS, CBT | AG-TURN, AG-TOOL, WS-DIFF-APPLY, WS-OPERATION | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| X-SEQ-004 | docx 等二进制文档格式的解析/生成必须经 DOC 转换管线，任何模块不得内置二进制文档转换库或另立转换路径 | DOC, ED, WS, PRV, CBT, AG | DOC-CONVERT, ED-EDIT | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| X-FORBID-005 | 上层模块（DE/AG/REF 等）不得绕过 ED 装饰层与编辑接口直接操纵编辑器内部文档状态；编辑器文档模型的修改必经 ED 受控接口 | ED, DE, AG, REF | ED-EDIT, ED-DECOR | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| X-SEQ-002 | 前端不得跨层直连文件系统/数据库/网络，必经 Service → Tauri command → Rust 后端 | SYS, WS, ED, DE, AG, CBT, DOC, PRV, REF, AST, KB, TPL, ACCT, ENT | CLOUD-AUTH, CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| X-FORBID-003 | 模块依赖必须无环；SYS 为架构底座不得反向依赖任何业务模块 | SYS, WS, ED, DE, AG, CBT, DOC, PRV, REF, AST, KB, TPL, ACCT, ENT | CLOUD-AUTH, CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md |
| X-FORBID-007 | 前端 Store 不得另立权威业务状态，须投影后端状态机（SM-*）与控制态（workspace.db）；界面流转由后端状态决定，前端只呈现与转达意图，不得本地维护与后端可漂移的并行业务状态 | SYS, WS, ED, DE, AG, CBT, DOC, AST, KB, TPL, REF, PRV, ACCT, ENT | ED-EDIT, AG-TURN, DE-DIFF, WS-FS, WS-SAVE, CBT-BUILD | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| X-FORBID-012 | 禁止经前端 UI 命令总线、模拟工具栏点击或视觉桥接绕过 Diff Edit 修改文档内容、样式或写盘页面设置，或绕过 WorkspaceOperation 前置裁决修改磁盘资源 | SYS, AG, ED, WS, DE | SYS-UI-BRIDGE, AG-VISUAL-WORKBENCH, DE-DIFF, WS-FS | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| X-SHARED-003 | 文件格式能力必须单一真源（扩展名→打开表面/宿主/预览/导出/锚点只查一张表）且新格式先过准入四问；预览渲染器不得自建排版语义（分页/浮动/字体度量/断行测量） | SYS, WS, ED, PRV, DE, AG, DOC | PRV-VIEW, ED-EDIT, DE-DIFF, SYS-UI-BRIDGE | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| X-SHARED-001 | 跨模块传递的实体/类型/枚举集合必须经 SYS 数据结构契约层（本文）定义，模块不得私自定义跨模块共享结构 | SYS, WS, ED, DE, AG, CBT, DOC, PRV, REF, AST, KB, TPL, ACCT, ENT | DATA-MIGRATE | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| X-SHARED-002 | Agent 运行时共享对象（RuntimeProfile/AgentSession/AgentTurn/IntentResult/CapabilityGrant/TaskRun/TaskPlan/TaskStep/TurnEvent/EvidenceLedger/ExternalContentRef/MemorySelectionRef/AgentContextFacts/ProjectReport/AppActionSpec）的职责、身份、事件真值、隔离与边界以 SYS 数据结构契约层（A-SYS-I-P-01 §3.1/§3.10）为唯一契约来源；3 条硬门禁（工作区/密钥/订阅边界、不可逆内容写经 Diff Edit 与破坏性/外部操作经 DecisionRequest、外部与引用数据仅限 data-only）及 S2/S3 写路径始终维持 fail-closed，任何模块不得以 Prompt、前端参数或模型请求绕过；在硬门禁之内，S0 纯只读与 S1 可逆本地动作允许经统一 ActionRegistry 与 ActionPolicyEngine 按需发现与放行 | SYS, AG, DE, ED, WS, REF, AST | AG-TURN, AG-ACTION-ENGINE, SYS-ACTION-BUS, DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY, REF-INJECT, AST-MEMORY, IPC-CALL | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| X-FORBID-013 | 声明不可替代安全兜底（Untrusted Metadata 原则）：AppActionSpec.effect_tier 与 reversible 仅用于发现排序与策略路由提示，S0_PureRead 与 S1_ReversibleLocal 动作处理器在 Rust 编译期句柄层严禁获取 DiskState 写句柄或既有文档 LogicalState 写句柄，物理杜绝元数据误标导致越权写盘或绕过 Diff Edit/DecisionRequest | SYS, AG, WS, ED, DE, DOC, PRV | SYS-ACTION-BUS, AG-ACTION-ENGINE, DE-DIFF, WS-FS | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| X-FORBID-001 | 客户端不得持有或落地模型 provider 密钥，密钥仅服务端（AiGateway）持有 | SYS, ENT, ACCT, AG, CBT, AST, KB, TPL | CLOUD-INVOKE, CLOUD-GATE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| X-SEQ-001 | 任何模型调用前必须先过订阅门禁硬门（CLOUD-GATE），无有效订阅一律拒绝，禁止跳过门禁直连网关 | ENT, AG, CBT, AST, KB, TPL | CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| X-FORBID-002 | 订阅门禁不得存在客户端绕过路径，裁决以服务端为准，客户端不得本地缓存通过结论跳过校验 | ENT, SYS | CLOUD-GATE | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| X-SEQ-003 | 状态化核心链（APC §6 强制阈值）必须先建状态机并在总图登记 machine_id 方可进入实现，未注册者阻断进入代码 | SYS, WS, ED, DE, AG, CBT, DOC, AST | CLOUD-AUTH, CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| X-INTER-001 | 跨模块状态转移必须在总图登记转移契约，转移两侧 owner 状态机对接点须一致，不得各自假设状态/事件 | SYS, WS, ED, DE, AG, CBT | CLOUD-GATE, CLOUD-INVOKE | docs/01_modules/SYS/A-SYS-M-S-01_状态机总图.md |
| X-FORBID-010 | 应用正常退出（非崩溃）完成前，当前 workspace 不得残留 status=pending 的 diff、effect_status=awaiting_save 的效果或 dirty=1 的未保存文档；不满足时必须阻断退出并呈现统一决策入口，不得静默继续退出或静默丢弃 | SYS, DE, ED, WS, AG | APP-CLOSE, DE-DIFF, ED-EDIT, WS-SAVE, AG-TURN | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| X-FORBID-011 | 应用启动时，任何跨会话残留的 pending diff、awaiting_save 效果或未保存 LogicalState 快照不得被当作可信权威态直接恢复为可裁决/可编辑态；必须先经异常退出清算转终态/丢弃，只能以只读历史形态呈现 | SYS, DE, ED, WS | APP-CLOSE, DE-DIFF, ED-EDIT, DATA-MIGRATE | docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md |
| X-FORBID-004 | 文件操作/搜索/diff/上下文读取的目标路径不得越出活动 workspace root；任一越界路径一律拒绝，不静默截断或回退到 workspace 外 | WS, ED, DE, AG, CBT, REF, AST, KB, TPL, DOC, PRV | WS-FS, WS-SAVE, WS-DIFF-APPLY, WS-TIMELINE | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |

### 术语注册表

| term_id | 所属链路 | 正式中文名 | 正式英文名 | 禁用别名 | 来源文档 |
| --- | --- | --- | --- | --- | --- |
| TERM-PCG-001 | PCG-GENERATE, PCG-AUDIT | 产品能力项 | ProductCapability | 功能点, feature点, 产品功能块 | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md |
| TERM-PCG-002 | PCG-GENERATE, PCG-AUDIT | 能力变体 | CapabilityVariant | 功能组合, 功能分支, capability组合 | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md |
| TERM-PCG-003 | PCG-GENERATE | 产品能力沙盘 | ProductCapabilityAtlas | 功能总表, 产品功能图, 特性大盘 | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md |
| TERM-PCG-004 | PCG-AUDIT | 正式主链 | CanonicalChain | 唯一路径, 固定链路, 主流程代码 | docs/00_core/A-CORE-C-P-02_产品能力图谱规范.md |
| TERM-CORE-001 | IPC-CALL, ED-EDIT, ED-DECOR, DE-DIFF, WS-FS, WS-SAVE | 磁盘态 | DiskState | 文件内容, 原始内容, 磁盘内容, 字节态, 物理态 | docs/00_core/A-CORE-C-T-01_三态模型.md |
| TERM-CORE-002 | IPC-CALL, ED-EDIT, ED-DECOR, DE-DIFF, WS-FS, WS-SAVE | 逻辑态 | LogicalState | 编辑状态, 内存状态, 缓存状态, 运行态, 编辑缓存, 草稿内容 | docs/00_core/A-CORE-C-T-01_三态模型.md |
| TERM-CORE-003 | IPC-CALL, ED-DECOR, ED-EDIT | 显示态 | DisplayState | 渲染态, 呈现层, 装饰态, 可视化状态, 界面态, 屏幕态 | docs/00_core/A-CORE-C-T-01_三态模型.md |
| TERM-CORE-004 | DE-DIFF, AG-TURN, AG-ASSIST, CBT-BUILD | 逻辑态候选 | LogicalCandidate | AI建议, 修改提议, 待定编辑, 提案态, 候选内容, 草案内容 | docs/00_core/A-CORE-C-T-01_三态模型.md |
| TERM-AG-001 | AG-TURN | 代理回合 | AgentTurn | 对话轮, 轮次, 会话轮, round, 聊天回合 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-002 | AG-TOOL | 工具调用 | ToolCall | 函数调用, function call, 工具执行, 能力调用 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-003 | AG-ASSIST | 局部修改 | InlineAssist | 内联辅助, 行内辅助, 内联建议, inline建议, 行内AI | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-004 | AG-ASSIST | 辅助续写 | Autocomplete | 自动补全, 自动完成, 补全建议, 智能补全, 续写补全 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-006 | AG-TURN | 编辑模式 | EditMode | 对话模式, chat模式, chat 模式, 对话编辑模式 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-007 | AG-TURN | 代理构建 | BuildMode | 构建模式, agent模式, agent 模式, Chat Build, chat-build | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-008 | AG-TURN | 代理编辑 | AgentEdit | 对话编辑, 对话编辑板块 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-009 | AG-TURN | 代理编辑会话 | AgentSession | 聊天标签, 对话标签, 会话标签, agent标签, chat tab, session tab | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-010 | AG-MODEL-CATALOG, AG-ASSIST, AG-TURN | 预设模型 | PresetModel | 内置模型, 托管模型, 官方模型 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-011 | AG-TURN | 消息片段 | MessageSegment | 消息块, 消息段, 文本片段, 卡片锚点, segment | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-012 | AG-TURN, AG-TOOL | 本轮意图结果 | IntentResult | 意图布尔值, 编辑意图标记, intent flag, 意图关键词结果 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-013 | AG-TURN | 运行时档位 | RuntimeProfile | 运行时配置, 能力档位, runtime 配置, profile 档位, 代理档位, 运行配置 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-014 | AG-TURN, AG-TOOL | 当轮能力授权 | CapabilityGrant | 工具授权, 能力授权, 权限授予, grant, 当轮授权, 工具许可 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-015 | AG-TURN | 受限任务实例 | TaskRun | 任务实例, 后台任务, 任务队列, 子任务集合, task 实例, 复合任务对象 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-016 | AG-TURN | 任务步骤 | TaskStep | 任务步骤, 步骤, 子步骤, step 单元, 执行步 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-017 | AG-TURN | 任务级裁决请求 | DecisionRequest | 确认卡, 裁决项, decision 实例, 确认请求 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-018 | AG-TURN | 任务计划 | TaskPlan | 计划, 任务计划清单, plan 单元, 执行计划 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-019 | AG-TURN, AG-TOOL | 显式编辑目标集 | ExplicitEditTargetSet | 编辑白名单, 目标白名单, 跨文档白名单, 隐式目标集, 模型目标集 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-020 | AG-TURN | 代理上下文事实集 | AgentContextFacts | 上下文状态, 编辑器上下文, 项目上下文, AgentContext, context facts | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-021 | AG-TURN, AG-TOOL | 项目报告 | ProjectReport | 项目总结, 项目扫描报告, workspace 报告, 分析总结, 普通回答 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-022 | AG-TURN, AG-TOOL | 回合事件 | TurnEvent | 运行日志, 状态日志, 事件记录, event log, 回合日志 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-023 | AG-TURN, AG-TOOL | 证据账本 | EvidenceLedger | 读取日志, 证据列表, 阅读记录, evidence log, 工具证据 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-024 | AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE | 工作台结构化状态快照 | UiSnapshot | 界面JSON, 前端状态树, UI转储 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-025 | AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE | 渲染布局与样式体检 | LayoutAudit | 排版扫描, DOM体检, 样式巡检 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-026 | AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE | 局部真实渲染视觉捕获 | VisualCapture | 全屏截屏, 系统录屏, 桌面截图 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-027 | AG-VISUAL-WORKBENCH | 排版视觉自检闭环 | VisualSelfCheck | 自动审稿循环, 无限改排版, 视觉自动重做 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-028 | AG-ACTION-ENGINE, SYS-ACTION-BUS | 动作副作用分级 | SideEffectTier | 粗粒度读写开关, 一刀切权限档 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-029 | AG-ACTION-ENGINE | 动作策略裁决引擎 | ActionPolicyEngine | 硬编码白名单判断, 提示词权限判断 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-030 | AG-ACTION-ENGINE | 按需动作发现 | DeferredActionDiscovery | 全量工具灌注, 动态改写System提示词 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-036 | AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE | 渲染面契约 | SurfaceRenderContract | 页面几何适配器, 分页真源适配器, PageProvider, 渲染适配层 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-037 | AG-MODEL-CATALOG, AG-VISUAL-WORKBENCH | 视觉观察桥 | VisionObserverBridge | 视觉代理, 看图代理, VisionProxy, 二次视觉模型 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-031 | AG-MODEL-CATALOG, AG-TURN | 模态能力判定 | ModalitySupport | 视觉白名单, 硬编码视觉开关, 猜模型视觉能力 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-032 | AG-TOOL, AG-TURN, AG-ACTION-ENGINE | 代理权限级别 | AgentPermissionLevel | 权限开关, 上帝模式, 免审模式 | docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md |
| TERM-AG-005 | AG-TURN | 意图沿用判定 | IntentCarryover | 历史复用, 意图继承, 上下文继承, 意图沿袭, carryover | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| TERM-AG-033 | AG-TURN | 声明式渐进提示词包 | PromptPack | 静态提示词片段, 全局拼装串 | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| TERM-AG-034 | AG-TURN | 通用工作心智包 | WorkingMindset | 死板SOP, 固定工作流 | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| TERM-AG-035 | AG-TURN | 文档审美与排版心智包 | EditorialDesign | 固定模板集, 硬编码样式表 | docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md |
| TERM-AST-001 | AST-MEMORY | 记忆条目 | MemoryEntry | 记忆点, 记忆项, 记忆片段, memory条目 | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| TERM-AST-002 | REF-INJECT, AST-MEMORY | 显式项目记忆引用 | MemorySelectionRef | 记忆引用, 记忆选择, 记忆注入引用, 记忆条目引用, 记忆选中项 | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| TERM-AST-003 | AST-MEMORY, AG-TURN | 用户级写作偏好 | UserMemoryEntry | 全局记忆, 跨项目记忆, 用户画像记忆 | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| TERM-AST-004 | AST-MEMORY, AG-TURN | 会话级记忆 | SessionMemoryEntry | 临时记忆, 会话记忆条目, session memory | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| TERM-AST-005 | AST-MEMORY | 记忆层级 | MemoryTier | 记忆等级, 记忆层级枚举 | docs/01_modules/AST/A-AST-M-T-01_记忆协同技术设计.md |
| TERM-CBT-001 | CBT-BUILD | 构建回合 | BuildRun | 构建会话, 构建过程, build流程, 项目构建轮 | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| TERM-CBT-002 | CBT-BUILD | 构建任务 | BuildTask | 构建步骤, 子任务, build单元, 任务项 | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| TERM-CBT-003 | CBT-BUILD | 项目蓝图 | BuildBlueprint | 项目大纲, 构建大纲, 需求蓝图, blueprint | docs/01_modules/CBT/A-CBT-M-T-01_构建技术设计.md |
| TERM-DE-001 | DE-DIFF | 待裁决修改 | PendingDiff | 修改提案, 变更请求, 待定diff, 修改单, 待审修改 | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| TERM-DE-002 | DE-DIFF | 修改建议 | ChangeProposal | AI建议, 修改意见, 编辑建议, 产出建议 | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| TERM-DE-004 | DE-DIFF | 修改载荷 | DiffPayload | diff载荷, 内容载荷, payload, diff内容, 落盘载荷, 提案载荷 | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| TERM-DE-005 | DE-DIFF | 提案批次 | ProposalBatch | diff批次, 批量diff, 修改批次, 提案组, batch diff | docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md |
| TERM-DOC-001 | DOC-CONVERT | 样式子集 | StyleSubset | 样式白名单, 格式子集, 样式范围, 支持样式表 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-002 | DOC-CONVERT | 编辑草稿 | EditDraft | 草稿副本, draft文件, 临时编辑文件, 编辑副本 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-003 | DOC-CONVERT, ED-EDIT | b-docx | BDocx | 模拟docx, HTML模拟docx, 可编辑docx, 项目docx, 生成docx, docx编辑稿 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-004 | DOC-CONVERT | 字体身份修复 | FontIdentityFix | 字体fallback修复, 字形回退修复, 字体替换修复 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-005 | DOC-CONVERT, ED-EDIT, DE-DIFF | 单元格底纹 | TableCellShading | 单元格背景, 表格底色, 单元格填色, cell background | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-006 | DOC-CONVERT, ED-EDIT | b-pptx | BPptx | 模拟pptx, 可编辑pptx, pptx编辑稿, ppt草稿 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-DOC-007 | DOC-CONVERT, ED-EDIT | b-xlsx | BXlsx | 模拟xlsx, 可编辑xlsx, xlsx编辑稿, excel草稿 | docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md |
| TERM-ED-001 | ED-EDIT | 内容块 | Block | 内容节点, 段落块, 文本块, 块节点, chunk | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-002 | ED-DECOR | 编辑器装饰层 | EditorDecoration | 高亮层, 标注层, 覆盖层, overlay层, 装饰器层 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-004 | ED-EDIT | 字符锚 | CharAnchor | 字符偏移锚, 文本锚, 偏移量锚, inline锚, 字符定位符 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-005 | ED-EDIT | 选区引用 | SelectionRef | 选区信息, 拖拽引用, selection数据, 选区数据 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-006 | ED-EDIT | 样式操作 | StyleOp | 样式指令, 格式操作, style命令, 样式patch | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-007 | ED-EDIT, AG-TOOL, DE-DIFF | 表格操作 | TableOperation | 表格指令, 表格补丁, table命令 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-008 | ED-EDIT, AG-TOOL, DE-DIFF, DOC-CONVERT | 图片操作 | ImageOperation | 图片指令, 图片补丁, image命令 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-010 | ED-EDIT, DOC-CONVERT | 文档文字方向 | DocTextDirection | 竖排开关, 文本方向模式 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-011 | ED-EDIT, DOC-CONVERT | 页面边框 | PageBorder | 纸张框线, 页框装饰 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-012 | ED-EDIT, DOC-CONVERT | 页面行号 | LineNumbers | 段落编号条, 行标 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-013 | ED-EDIT | 多页并排视图 | MultiPageSpread | 双页模式, 并排预览 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-014 | ED-EDIT | 本地访问锁 | LocalDocumentLock | 文档真加密, OOXML加密 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-015 | ED-EDIT | 智能题注与交叉引用 | CaptionAndCrossRef | 图片说明条, 编号链接 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-016 | ED-EDIT, DOC-CONVERT | DOCX 2.0 内存会话 | DocxV2Session | V2缓存, 字节草稿 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-017 | ED-EDIT | 统一封面页 | CoverPage | 封套块, 封面占位 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-018 | ED-EDIT | 所见即所得分页符 | PageBreak | 强制换页线, 虚拟分页条 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-019 | ED-EDIT, AG-TOOL | DOCX 统一文档引擎 | DocxUde | 旧版BDocx引擎, HTML编辑引擎 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-020 | ED-EDIT, AG-TOOL | UDE 动态操作目录 | UdeOpCatalog | 静态能力清单, 硬编码算子表 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-021 | ED-EDIT, AG-TOOL | 统一文档逻辑态 | UniversalState | 临时态, 内存副本 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-022 | ED-EDIT, AG-TOOL | DOCX 零 DOM 体检器 | DocxLinter | HTML质检器, 8规则检查 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-ED-009 | ED-EDIT | 嵌入块 | EmbeddedComponent | 动画块, HTML 卡片 | docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md |
| TERM-KB-001 | KB-RETRIEVE | 知识条目 | KnowledgeEntry | 知识点, 资料条目, 知识片段, kb条目 | docs/01_modules/KB/A-KB-M-T-01_知识库技术设计.md |
| TERM-REF-001 | REF-INJECT | 引用锚 | ReferenceAnchor | 引用链接, 引用指针, mention锚, 引用定位符 | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-REF-002 | REF-INJECT | 注入载荷 | InjectionPayload | 上下文载荷, 注入内容包, 引用载荷, 引用内容体 | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-REF-003 | REF-INJECT | 引用输入载荷 | ReferencePayload | 引用内容包, 引用输入包, ref payload, mention payload | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-REF-004 | REF-INJECT | 引用令牌 | ReferenceToken | 引用标签, 输入标签, inline ref chip, 引用片 | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-REF-005 | REF-INJECT, AG-TURN | 外部内容引用 | ExternalContentRef | 外部文件引用, 外部读取引用, 外部内容令牌, 外部分片引用, 附加文件引用 | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-REF-006 | REF-INJECT, AG-TURN, AG-TOOL | 暂存附件 | StagedAttachment | 临时图缓存, 聊天上传图, 裸Base64附件, 外部粘贴文件流 | docs/01_modules/REF/A-REF-M-T-01_引用技术设计.md |
| TERM-SYS-001 | IPC-CALL | 设计令牌 | DesignToken | CSS变量, 设计变量, 视觉令牌, token系统, 视觉常量, design token | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| TERM-DE-003 | DE-DIFF | 修改卡 | DiffCard | diff卡片, AI建议卡, 修改面板, 修改组件, 变更卡, 审阅卡 | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| TERM-ED-003 | ED-DECOR | 绿色审阅层 | GreenReview | 绿色高亮, 编辑器diff层, diff装饰, 正文高亮层, 修改高亮, green review | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| TERM-SYS-003 | SYS-UI-BRIDGE | 前端UI代理桥接 | UiAgentBridge | UI机器人, GUI代理层, 前端遥控器, DOM点击代理 | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| TERM-SYS-004 | SYS-UI-BRIDGE | 工作台统一命令总线 | UiCommandRegistry | 工具栏模拟点击, 假点击总线, 按钮脚本器 | docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md |
| TERM-SYS-005 | SYS-ACTION-BUS, AG-ACTION-ENGINE | 统一应用动作声明 | AppActionSpec | 静态工具白名单项, 硬编码命令描述, 自由脚本声明 | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| TERM-SYS-006 | SYS-ACTION-BUS, AG-ACTION-ENGINE | 统一应用动作注册表 | ActionRegistry | 双轨命令表, 孤立工具清单, 动态插件市场 | docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md |
| TERM-CLOUD-001 | CLOUD-GATE | 订阅门禁 | SubscriptionGate | 订阅校验, 会员校验, 付费门槛, 鉴权门 | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| TERM-CLOUD-002 | CLOUD-INVOKE | AI网关 | AiGateway | 模型代理, API网关, 代理服务, provider代理 | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| TERM-CLOUD-003 | CLOUD-AUTH | 会话令牌 | SessionToken | 登录态, token, 认证令牌, 鉴权码 | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| TERM-CLOUD-004 | CLOUD-INVOKE | BYOK透传 | ByokPassthrough | 自带密钥, 自定义key, 用户密钥直连 | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| TERM-SYS-002 | AG-TURN, AG-TOOL, ED-EDIT, DE-DIFF, DOC-CONVERT | BDocx能力清单 | BDocxCapabilityManifest | BDocx能力表, 代理能力表, 编辑能力列表, 能力白名单 | docs/01_modules/SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md |
| TERM-TPL-001 | TPL-FLOW | 写作模板 | Template | 文档模板片, 提示模板项, 样板, template条目 | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| TERM-TPL-002 | TPL-FLOW | 写作工作流 | WritingWorkflow | 流程, 工作流程, pipeline, 写作流程图 | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| TERM-TPL-003 | TPL-FLOW | 效率库 | EfficiencyLibrary | 模板库 | docs/01_modules/TPL/A-TPL-M-T-01_模板工作流技术设计.md |
| TERM-WS-001 | WS-FS | 工作区 | Workspace | 工作空间, 项目根目录, 工作目录, root目录, 项目目录 | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| TERM-WS-002 | WS-TIMELINE | 文档时间轴 | DocumentTimeline | 历史记录, 版本历史, 历史栈, 版本栈, 历史链 | docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md |
| TERM-WS-003 | WS-OPERATION, AG-TURN | 工作区资源操作 | WorkspaceOperation | 文件整理,文件操作diff,资源diff,结构diff,文件树diff | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| TERM-WS-004 | WS-OPERATION, AG-TURN | 工作区资源操作计划 | WorkspaceOperationPlan | 删除diff,操作草稿,文件修改建议,结构Proposal | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| TERM-WS-005 | WS-TIMELINE, WS-OPERATION | 工作区时间轴 | WorkspaceTimeline | 回收站,撤销栈,文件历史栈,项目版本栈 | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| TERM-WS-006 | WS-TIMELINE, WS-OPERATION | 工作区资源操作条目 | WorkspaceOperationEntry | 删除节点,文件diff节点,操作日志行 | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |
| TERM-WS-007 | WS-OPERATION, DE-DIFF, AG-TURN | 新建文档绑定 | CreateDocumentBundle | 新建diff,空文件diff,创建提案 | docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md |

### 状态机注册表

| machine_id | owner_module | status | source_type | chain | rules | initial_state | terminal_states | 来源文档 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SM-AG-01 | AG | active | design | AG-TURN | BR-AG-STATE-001, BR-AG-STATE-002, BR-AG-STATE-005, BR-AG-VERIFY-001, BR-AG-DATA-001, BR-AG-DATA-002, BR-AG-DATA-003, BR-AG-DATA-004, BR-AG-DATA-005, BR-AG-DATA-008, BR-AG-PERSIST-001, BR-AG-OBS-001, BR-SYS-STATE-007, BR-SYS-STATE-008 | Idle | Completed, Cancelled, Denied, TurnError | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| SM-AG-04 | AG | active | design | AG-TURN | BR-SYS-STATE-008, BR-AG-STATE-001, BR-AG-STATE-002, BR-CORE-STATE-001, BR-AG-DATA-003, BR-AG-DATA-008 | Projected | Completed, Failed, Cancelled, Interrupted | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| SM-AG-02 | AG | active | design | AG-TOOL, AG-ACTION-ENGINE | BR-AG-STATE-002, BR-AG-STATE-007, BR-AG-VERIFY-001, BR-AG-VERIFY-003, BR-AG-DATA-003, BR-AG-DATA-008, BR-AG-DATA-009, BR-AG-DATA-010, BR-AG-DATA-011, BR-AG-DATA-012, BR-AG-DATA-013, BR-AG-DATA-018, BR-AG-OBS-001, BR-AG-PERSIST-001, BR-SYS-STATE-008 | ModelStreaming | LoopCompleted, LoopAborted | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| SM-AG-03 | AG | active | design | AG-ASSIST | BR-AG-STATE-003, BR-AG-VERIFY-001, BR-AG-DATA-002, BR-AG-DATA-007 | Idle | Accepted, Dismissed | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| SM-AG-05 | AG | active | design | AG-VISUAL-WORKBENCH, SYS-UI-BRIDGE | BR-AG-STATE-006, BR-AG-VERIFY-002, BR-SYS-STATE-009 | Idle | CheckPassed, CheckBudgetExhausted, BridgeTimedOut, Cancelled, BridgeFailed | docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md |
| SM-AST-01 | AST | active | design | AST-MEMORY | BR-AST-STATE-001, BR-AST-DATA-001 | Capturing | Written, Revoked, Discarded | docs/01_modules/AST/A-AST-M-S-01_记忆协同状态机设计.md |
| SM-CBT-01 | CBT | active | design | CBT-BUILD | BR-CBT-STATE-001, BR-CBT-STATE-002, BR-CBT-DATA-001, BR-CBT-PERSIST-001 | Idle | Completed, Interrupted | docs/01_modules/CBT/A-CBT-M-S-01_构建状态机设计.md |
| SM-DE-01 | DE | active | design | DE-DIFF | BR-DE-DATA-001, BR-DE-STATE-001, BR-DE-STATE-002, BR-DE-DATA-003, BR-CORE-STATE-001, BR-CORE-STATE-002, BR-CORE-STATE-003 | Generating | Accepted, Rejected, Expired, GenFailed | docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md |
| SM-DOC-01 | DOC | active | design | DOC-CONVERT | BR-DOC-STATE-001, BR-DOC-DATA-001, BR-DOC-DATA-003 | Idle | Idle | docs/01_modules/DOC/A-DOC-M-S-01_文档转换状态机设计.md |
| SM-ED-01 | ED | active | design | ED-EDIT | BR-ED-STATE-001, BR-ED-DATA-001, BR-ED-DATA-002, BR-ED-DATA-003, BR-ED-DATA-006, BR-ED-DATA-012, BR-ED-VERIFY-001, BR-CORE-STATE-001, BR-CORE-STATE-003 | Closed | Closed | docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md |
| SM-SYS-01 | SYS | active | design | CLOUD-AUTH, CLOUD-GATE, CLOUD-INVOKE | BR-SYS-STATE-001, BR-SYS-VERIFY-001, BR-SYS-DATA-001 | Unauthenticated | GateDenied, InvokeCompleted, InvokeError | docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md |
| SM-SYS-02 | SYS | active | design | APP-CLOSE | BR-SYS-STATE-004, BR-SYS-STATE-005, BR-SYS-STATE-006, BR-SYS-DATA-005 | Idle | Closed | docs/01_modules/SYS/A-SYS-M-S-02_应用关闭状态机设计.md |
| SM-TPL-01 | TPL | active | design | TPL-FLOW | BR-TPL-STATE-001, BR-TPL-DATA-001 | Idle | Completed, Aborted | docs/01_modules/TPL/A-TPL-M-S-01_模板工作流状态机设计.md |
| SM-WS-01 | WS | active | design | WS-SAVE | BR-WS-PERSIST-001, BR-WS-DATA-001 | Idle | Saved, SaveError | docs/01_modules/WS/A-WS-M-S-01_工作台状态机设计.md |
| SM-WS-02 | WS | active | design | WS-DIFF-APPLY | BR-WS-STATE-001, BR-WS-DATA-002, BR-CORE-STATE-002 | AwaitingDecision | Applied, Discarded, ApplyError | docs/01_modules/WS/A-WS-M-S-01_工作台状态机设计.md |
| SM-WS-03 | WS | active | design | WS-TIMELINE | BR-WS-STATE-002, BR-WS-DATA-002 | Browsing | Restored, RestoreError | docs/01_modules/WS/A-WS-M-S-01_工作台状态机设计.md |
| SM-WS-04 | WS | active | design | WS-OPERATION | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002, BR-WS-PERSIST-003 | Planning | Completed, Rejected, Expired, FailedCompensated, PartialFailed | docs/01_modules/WS/A-WS-M-S-02_工作区资源操作状态机设计.md |

### 链路视图

#### AG-ACTION-ENGINE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-AG-DATA-018-QUERY-AG-AG-ACTION-ENGINE-002 | QUERY | BR-AG-DATA-018 term_ref: TERM-AG-030, TERM-SYS-006 | src-tauri/src/ag/action_meta_tools.rs | 97 | - |
| BR-AG-DATA-018-RB-AG-AG-ACTION-ENGINE-003, BR-AG-STATE-007-RB-AG-AG-ACTION-ENGINE-003 | RB | BR-AG-DATA-018, BR-AG-STATE-007 term_ref: TERM-AG-029, TERM-SYS-006 | src-tauri/src/ag/action_meta_tools.rs | 327 | - |
| BR-AG-STATE-007-API-AG-AG-ACTION-ENGINE-001 | API | BR-AG-STATE-007 | src-tauri/src/ag/action_providers/mod.rs | 58 | - |
| BR-AG-DATA-021-API-AG-AG-MAP-002 | API | BR-AG-DATA-021 | src-tauri/src/ag/action_providers/mod.rs | 2765 | - |
| BR-AG-VERIFY-003-GUARD-AG-AG-ACTION-ENGINE-001, BR-AG-STATE-007-GUARD-AG-AG-ACTION-ENGINE-001 | GUARD | BR-AG-VERIFY-003, BR-AG-STATE-007 term_ref: TERM-AG-028, TERM-AG-029 | src-tauri/src/ag/policy_engine.rs | 154 | - |
| BR-AG-VERIFY-001-EFFECT-AG-AG-ACTION-ENGINE-002 | EFFECT | BR-AG-VERIFY-001 | src-tauri/src/ent/gateway/web.rs | 136 | - |
| BR-AG-DATA-021-RB-AG-AG-MAP-001 | RB | BR-AG-DATA-021 | src-tauri/src/map/mod.rs | 33 | - |

#### AG-ASSIST

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-009 | RB | BR-AG-STATE-003 term_ref: TERM-AG-004 | src/components/ag/AutocompleteOverlay.tsx | 18 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-007 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/Editor.tsx | 2074 | - |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-003 | EFFECT | BR-AG-STATE-003 term_ref: TERM-AG-004 | src/components/ed/Editor.tsx | 2272 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-002 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/Editor.tsx | 3986 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-004 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/assistPlacement.ts | 36 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-005 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/assistPlacement.ts | 60 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-006 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/assistPlacement.ts | 78 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-003 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/components/ed/assistPlacement.ts | 96 | - |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-002 | EFFECT | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/services/agAssistService.ts | 141 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-008 | RB | BR-AG-STATE-003 term_ref: TERM-AG-003, TERM-AG-004 | src/store/assistStore.ts | 98 | - |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-001 | RB | BR-AG-STATE-003 | src-tauri/src/ag/assist.rs | 40 | - |
| BR-AG-DATA-002-DATA-AG-AG-ASSIST-011 | DATA | BR-AG-DATA-002 | src-tauri/src/ag/assist_prompt.rs | 48 | - |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-010 | EFFECT | BR-AG-STATE-003 | src-tauri/src/ag/assist_runtime.rs | 145 | - |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-001, BR-AG-VERIFY-001-EFFECT-AG-AG-ASSIST-001 | EFFECT | BR-AG-STATE-003, BR-AG-VERIFY-001 | src-tauri/src/ag/assist_runtime.rs | 188 | - |

#### AG-MODEL-CATALOG

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-004 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-031 | src/services/referencePayloadAttachments.ts | 227 | - |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-005 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-031 | src/store/modelStore.ts | 266 | - |
| BR-AG-DATA-007-QUERY-AG-AG-MODEL-CATALOG-013 | QUERY | BR-AG-DATA-007 term_ref: TERM-AG-010 | src/store/modelStore.ts | 414 | AG-ASSIST, AG-TURN |
| BR-AG-DATA-006-EFFECT-AG-AG-MODEL-CATALOG-006 | EFFECT | BR-AG-DATA-006 term_ref: TERM-AG-010 | src/store/modelStore.ts | 440 | - |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-006 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-037 | src-tauri/src/ag/vision_observer.rs | 136 | - |
| BR-AG-DATA-019-EFFECT-AG-AG-MODEL-CATALOG-005 | EFFECT | BR-AG-DATA-019 term_ref: TERM-AG-037 | src-tauri/src/ag/vision_observer.rs | 255 | - |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-003 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-031 | src-tauri/src/ag/vision_tools.rs | 39 | - |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-008 | EFFECT | BR-AG-DATA-019 term_ref: TERM-AG-031 | src-tauri/src/ent/gateway/catalog.rs | 120 | - |
| BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-003 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-031 | src-tauri/src/ent/gateway/catalog.rs | 154 | - |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-001 | EFFECT | BR-AG-DATA-019 term_ref: TERM-AG-031 | src-tauri/src/ent/gateway/catalog.rs | 292 | - |
| BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-002 | QUERY | BR-AG-DATA-019 term_ref: TERM-AG-031 | src-tauri/src/ent/gateway/catalog.rs | 332 | - |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007 | EFFECT | BR-AG-DATA-019 term_ref: TERM-AG-031, TERM-AG-010 | src-tauri/src/ent/gateway/catalog.rs | 543 | - |

#### AG-TOOL

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-AG-DATA-020-QUERY-AG-AG-TOOL-001 | QUERY | BR-AG-DATA-020 term_ref: TERM-REF-006 | src-tauri/src/ag/attachments.rs | 186 | - |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-001 | DATA | BR-SYS-DATA-006 term_ref: TERM-SYS-002 | src-tauri/src/ag/bdocx_capabilities.rs | 609 | - |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-002 | DATA | BR-SYS-DATA-006 term_ref: TERM-SYS-002, TERM-ED-008 | src-tauri/src/ag/bdocx_capabilities.rs | 913 | - |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-021, BR-ED-DATA-005-GUARD-AG-AG-TOOL-021 | GUARD | BR-SYS-DATA-006, BR-ED-DATA-005 term_ref: TERM-SYS-002, TERM-ED-006, TERM-ED-004 | src-tauri/src/ag/bdocx_capabilities.rs | 1637 | - |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-022, BR-ED-DATA-003-GUARD-AG-AG-TOOL-022 | GUARD | BR-SYS-DATA-006, BR-ED-DATA-003 term_ref: TERM-SYS-002, TERM-ED-008 | src-tauri/src/ag/bdocx_capabilities.rs | 2007 | - |
| BR-AG-DATA-003-RB-AG-AG-TOOL-016, BR-ED-DATA-001-RB-AG-AG-TOOL-016, BR-DE-DATA-001-RB-AG-AG-TOOL-016 | RB | BR-AG-DATA-003, BR-ED-DATA-001, BR-DE-DATA-001 term_ref: TERM-ED-001 | src-tauri/src/ag/block_ops.rs | 501 | - |
| BR-AG-DATA-010-GUARD-AG-AG-TOOL-061 | GUARD | BR-AG-DATA-010 | src-tauri/src/ag/block_ops.rs | 927 | - |
| BR-AG-DATA-001-QUERY-AG-AG-TOOL-011, BR-ED-DATA-003-QUERY-AG-AG-TOOL-011 | QUERY | BR-AG-DATA-001, BR-ED-DATA-003 term_ref: TERM-ED-008, TERM-DOC-003 | src-tauri/src/ag/blocks.rs | 373 | - |
| BR-AG-DATA-005-DATA-AG-AG-TOOL-058 | DATA | BR-AG-DATA-005 | src-tauri/src/ag/blocks.rs | 756 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TOOL-046, BR-SYS-STATE-007-QUERY-AG-AG-TOOL-046 | QUERY | BR-AG-PERSIST-001, BR-SYS-STATE-007 | src-tauri/src/ag/capability_runtime.rs | 66 | AG-TURN |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-048, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-048, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-048 | EFFECT | BR-AG-STATE-002, BR-SYS-STATE-007, BR-AG-PERSIST-001 | src-tauri/src/ag/capability_runtime.rs | 581 | AG-TURN |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-046, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-046, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-046 | EFFECT | BR-AG-STATE-002, BR-SYS-STATE-007, BR-AG-PERSIST-001 | src-tauri/src/ag/capability_runtime.rs | 663 | AG-TURN |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-112 | DATA | BR-AG-STATE-002 term_ref: TERM-AG-002 | src-tauri/src/ag/compute_tools.rs | 576 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-113 | QUERY | BR-AG-DATA-014 term_ref: TERM-AG-002 | src-tauri/src/ag/compute_tools.rs | 803 | - |
| BR-AG-STATE-002-RB-AG-AG-TOOL-096 | RB | BR-AG-STATE-002 term_ref: TERM-AG-002 | src-tauri/src/ag/core/scheduler.rs | 47 | - |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-102 | QUERY | BR-AG-DATA-003 term_ref: TERM-AG-002 | src-tauri/src/ag/doc_review_tools.rs | 96 | - |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-103 | QUERY | BR-AG-DATA-003 term_ref: TERM-AG-002, TERM-CORE-002 | src-tauri/src/ag/doc_review_tools.rs | 313 | - |
| BR-WS-DATA-002-QUERY-AG-AG-TOOL-104 | QUERY | BR-WS-DATA-002 term_ref: TERM-AG-002, TERM-WS-002 | src-tauri/src/ag/doc_review_tools.rs | 468 | - |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-310 | QUERY | BR-AG-DATA-018 | src-tauri/src/ag/docx_ude_tools.rs | 375 | - |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-311 | QUERY | BR-AG-DATA-018 | src-tauri/src/ag/docx_ude_tools.rs | 615 | - |
| BR-AG-DATA-018-EFFECT-AG-AG-TOOL-312 | EFFECT | BR-AG-DATA-018 | src-tauri/src/ag/docx_ude_tools.rs | 657 | - |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-004, BR-ED-DATA-001-GUARD-AG-AG-TOOL-004, BR-ED-DATA-003-GUARD-AG-AG-TOOL-004 | GUARD | BR-SYS-DATA-006, BR-ED-DATA-001, BR-ED-DATA-003 term_ref: TERM-SYS-002, TERM-ED-008 | src-tauri/src/ag/edit_image_runtime.rs | 8 | - |
| BR-DE-DATA-002-DATA-AG-AG-TOOL-060, BR-DE-DATA-001-DATA-AG-AG-TOOL-060 | DATA | BR-DE-DATA-002, BR-DE-DATA-001 | src-tauri/src/ag/edit_projection.rs | 12 | DE-DIFF |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-047, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-047 | EFFECT | BR-AG-STATE-002, BR-AG-DATA-003 | src-tauri/src/ag/edit_runtime.rs | 17 | DE-DIFF |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-001-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-002-EFFECT-AG-AG-TOOL-017 | EFFECT | BR-AG-STATE-002, BR-AG-DATA-003, BR-DE-DATA-001, BR-DE-DATA-002 | src-tauri/src/ag/edit_runtime.rs | 72 | DE-DIFF, ED-EDIT |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-058, BR-AG-DATA-009-GUARD-AG-AG-TOOL-058 | GUARD | BR-AG-STATE-002, BR-AG-DATA-009 | src-tauri/src/ag/edit_support.rs | 100 | - |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-059, BR-AG-DATA-010-GUARD-AG-AG-TOOL-059 | GUARD | BR-AG-STATE-002, BR-AG-DATA-010 | src-tauri/src/ag/edit_support.rs | 278 | - |
| BR-ED-DATA-007-GUARD-AG-AG-TOOL-018 | GUARD | BR-ED-DATA-007 term_ref: TERM-ED-007 | src-tauri/src/ag/edit_table_runtime.rs | 8 | DE-DIFF, ED-EDIT |
| BR-AG-DATA-016-RB-AG-AG-TOOL-111 | RB | BR-AG-DATA-016 term_ref: TERM-AG-002, TERM-WS-007, TERM-CORE-002 | src-tauri/src/ag/format_convert_tools.rs | 138 | - |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-114 | DATA | BR-SYS-STATE-008 term_ref: TERM-AG-002, TERM-AG-015 | src-tauri/src/ag/interaction_tools.rs | 83 | - |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-115 | QUERY | BR-AG-DATA-003 term_ref: TERM-AG-002 | src-tauri/src/ag/interaction_tools.rs | 213 | - |
| BR-KB-DATA-002-QUERY-AG-AG-TOOL-105 | QUERY | BR-KB-DATA-002 term_ref: TERM-AG-002, TERM-KB-001 | src-tauri/src/ag/local_assets_tools.rs | 19 | - |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-106 | QUERY | BR-TPL-DATA-001 term_ref: TERM-AG-002, TERM-TPL-001 | src-tauri/src/ag/local_assets_tools.rs | 84 | - |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-107 | QUERY | BR-TPL-DATA-001 term_ref: TERM-AG-002, TERM-TPL-001 | src-tauri/src/ag/local_assets_tools.rs | 117 | - |
| BR-AG-DATA-004-DATA-AG-AG-TOOL-061 | DATA | BR-AG-DATA-004 | src-tauri/src/ag/model_output.rs | 381 | AG-TURN |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-321 | DATA | BR-SYS-STATE-008 term_ref: TERM-AG-002, TERM-AG-015 | src-tauri/src/ag/plan_tools.rs | 296 | AG-TURN |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-326 | QUERY | BR-AG-DATA-018 | src-tauri/src/ag/pptx_ude_tools.rs | 123 | - |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-327 | QUERY | BR-AG-DATA-018 | src-tauri/src/ag/pptx_ude_tools.rs | 139 | - |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-320, BR-AG-DATA-002-QUERY-AG-AG-TOOL-320 | QUERY | BR-AG-DATA-018, BR-AG-DATA-002 term_ref: TERM-AG-002 | src-tauri/src/ag/skill_registry.rs | 351 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-108 | QUERY | BR-AG-DATA-014 term_ref: TERM-AG-002 | src-tauri/src/ag/spreadsheet_tools.rs | 125 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-109 | QUERY | BR-AG-DATA-014 term_ref: TERM-AG-002 | src-tauri/src/ag/spreadsheet_tools.rs | 144 | - |
| BR-AG-DATA-003-GUARD-AG-AG-TARGETSET-003 | GUARD | BR-AG-DATA-003 term_ref: TERM-AG-019, TERM-DE-002 | src-tauri/src/ag/target_set.rs | 359 | DE-DIFF |
| BR-AG-STATE-002-RB-AG-AG-TOOL-001 | RB | BR-AG-STATE-002 term_ref: TERM-AG-002 | src-tauri/src/ag/tool.rs | 60 | - |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-001 | GUARD | BR-AG-STATE-002 | src-tauri/src/ag/tool.rs | 102 | - |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-044, BR-SYS-DATA-008-DATA-AG-AG-TOOL-044 | DATA | BR-AG-STATE-002, BR-SYS-DATA-008 term_ref: TERM-AG-002, TERM-AG-014 | src-tauri/src/ag/tool_exec.rs | 15 | - |
| BR-AG-STATE-002-QUERY-AG-AG-TOOL-012, BR-AG-DATA-001-QUERY-AG-AG-TOOL-012, BR-WS-DATA-001-QUERY-AG-AG-TOOL-012 | QUERY | BR-AG-STATE-002, BR-AG-DATA-001, BR-WS-DATA-001 term_ref: TERM-ED-008, TERM-WS-001 | src-tauri/src/ag/tool_exec.rs | 630 | - |
| BR-AG-DATA-020-EFFECT-AG-AG-TOOL-003 | EFFECT | BR-AG-DATA-020 term_ref: TERM-REF-006 | src-tauri/src/ag/tool_exec.rs | 719 | - |
| BR-AG-DATA-005-DATA-AG-AG-TOOL-059, BR-AG-OBS-001-DATA-AG-AG-TOOL-059 | DATA | BR-AG-DATA-005, BR-AG-OBS-001 | src-tauri/src/ag/tool_exec.rs | 1038 | - |
| BR-AG-DATA-005-GUARD-AG-AG-TOOL-057, BR-AG-OBS-001-GUARD-AG-AG-TOOL-057 | GUARD | BR-AG-DATA-005, BR-AG-OBS-001 | src-tauri/src/ag/tool_exec.rs | 1116 | - |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-045, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-045 | GUARD | BR-AG-STATE-002, BR-SYS-STATE-007 | src-tauri/src/ag/tool_exec.rs | 1316 | - |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-097 | QUERY | BR-AG-DATA-003 term_ref: TERM-AG-002, TERM-AG-014 | src-tauri/src/ag/tool_platform.rs | 177 | - |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-098 | GUARD | BR-AG-STATE-002 term_ref: TERM-AG-002 | src-tauri/src/ag/tool_platform.rs | 246 | - |
| BR-AG-VERIFY-003-GUARD-AG-AG-TOOL-110, BR-AG-STATE-002-GUARD-AG-AG-TOOL-110 | GUARD | BR-AG-VERIFY-003, BR-AG-STATE-002 term_ref: TERM-AG-032 | src-tauri/src/ag/tool_registry.rs | 49 | AG-TURN |
| BR-SYS-STATE-008-GUARD-AG-AG-TOOL-040, BR-WS-STATE-003-GUARD-AG-AG-TOOL-040 | GUARD | BR-SYS-STATE-008, BR-WS-STATE-003 term_ref: TERM-AG-014, TERM-AG-015, TERM-WS-003 | src-tauri/src/ag/tool_registry.rs | 557 | WS-OPERATION |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | BR-AG-STATE-002, BR-SYS-STATE-007, BR-AG-DATA-003, BR-WS-DATA-001 term_ref: TERM-AG-014, TERM-AG-017, TERM-AG-019, TERM-WS-001 | src-tauri/src/ag/tool_registry.rs | 598 | - |
| BR-AG-DATA-003-GUARD-AG-AG-TOOL-033, BR-AG-STATE-002-GUARD-AG-AG-TOOL-033 | GUARD | BR-AG-DATA-003, BR-AG-STATE-002 term_ref: TERM-AG-019, TERM-AG-017 | src-tauri/src/ag/tool_registry.rs | 1402 | - |
| BR-AG-STATE-002-RB-AG-AG-TOOL-078, BR-AG-STATE-001-RB-AG-AG-TOOL-078 | RB | BR-AG-STATE-002, BR-AG-STATE-001 | src-tauri/src/ag/turn_loop_batch.rs | 1437 | AG-TURN |
| BR-AG-DATA-012-DATA-AG-AG-TOOL-063 | DATA | BR-AG-DATA-012 | src-tauri/src/ag/turn_proposal_projection.rs | 96 | - |
| BR-AG-STATE-002-RB-AG-AG-TOOL-068 | RB | BR-AG-STATE-002 | src-tauri/src/ag/turn_tool_dispatch.rs | 89 | - |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-038 | EFFECT | BR-AG-STATE-002 term_ref: TERM-AG-002 | src-tauri/src/ag/turn_tool_loop.rs | 587 | - |
| BR-AG-DATA-011-DATA-AG-AG-TOOL-062 | DATA | BR-AG-DATA-011 | src-tauri/src/ag/turn_tool_loop.rs | 615 | - |
| BR-AG-DATA-013-RB-AG-AG-TOOL-065 | RB | BR-AG-DATA-013 | src-tauri/src/ag/turn_tool_loop.rs | 792 | AG-TURN |
| BR-SYS-STATE-008-RB-AG-AG-TOOL-064 | RB | BR-SYS-STATE-008 term_ref: TERM-AG-012, TERM-AG-015 | src-tauri/src/ag/turn_tool_loop.rs | 847 | AG-TURN |
| BR-AG-DATA-011-EFFECT-AG-AG-TOOL-070 | EFFECT | BR-AG-DATA-011 | src-tauri/src/ag/turn_tool_loop.rs | 923 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TOOL-071 | EFFECT | BR-SYS-STATE-008 | src-tauri/src/ag/turn_tool_loop.rs | 1248 | - |
| BR-AG-STATE-002-RB-AG-AG-TOOL-067 | RB | BR-AG-STATE-002 | src-tauri/src/ag/turn_tool_loop.rs | 1387 | - |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-066 | GUARD | BR-AG-STATE-002 | src-tauri/src/ag/turn_tool_loop.rs | 1533 | - |
| BR-AG-STATE-002-RB-AG-AG-TOOL-069 | RB | BR-AG-STATE-002 | src-tauri/src/ag/turn_tool_loop.rs | 1682 | - |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-110 | QUERY | BR-AG-DATA-003 term_ref: TERM-AG-002 | src-tauri/src/ag/vision_tools.rs | 247 | - |
| BR-AG-DATA-020-QUERY-AG-AG-TOOL-002 | QUERY | BR-AG-DATA-020 term_ref: TERM-REF-006 | src-tauri/src/ag/vision_tools.rs | 384 | - |
| BR-AG-DATA-015-GUARD-AG-AG-TOOL-100 | GUARD | BR-AG-DATA-015 term_ref: TERM-AG-002 | src-tauri/src/ag/web_research.rs | 79 | - |
| BR-AG-DATA-015-RB-AG-AG-TOOL-101 | RB | BR-AG-DATA-015 term_ref: TERM-AG-002 | src-tauri/src/ag/web_research.rs | 195 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-301 | QUERY | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_edit_tools.rs | 135 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-302 | QUERY | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_edit_tools.rs | 182 | - |
| BR-AG-DATA-014-EFFECT-AG-AG-TOOL-303 | EFFECT | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_edit_tools.rs | 245 | - |
| BR-AG-DATA-014-EFFECT-AG-AG-TOOL-324 | EFFECT | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_edit_tools.rs | 1403 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-322 | QUERY | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_ude_tools.rs | 267 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-323 | QUERY | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_ude_tools.rs | 408 | - |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-325 | QUERY | BR-AG-DATA-014 | src-tauri/src/ag/xlsx_ude_tools.rs | 720 | - |
| BR-AG-DATA-015-EFFECT-AG-AG-TOOL-099 | EFFECT | BR-AG-DATA-015 term_ref: TERM-CLOUD-002, TERM-CLOUD-003 | src-tauri/src/ent/gateway/web.rs | 6 | - |

#### AG-TURN

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| UTIL-AG-AG-TURN-001 | UTIL | [] | src/components/ag/AgentPanel.tsx | 70 | - |
| UTIL-AG-AG-TURN-002 | UTIL | [] | src/components/ag/AgentPanel.tsx | 90 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-022 | RB | BR-AG-UI-001 | src/components/ag/AgentPanel.tsx | 156 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-112 | RB | BR-AG-STATE-001 | src/components/ag/AgentSessionContext.tsx | 17 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-018 | RB | BR-AG-STATE-001 | src/components/ag/AgentSessionContext.tsx | 41 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-019 | RB | BR-AG-STATE-001 | src/components/ag/AgentSessionContext.tsx | 53 | - |
| UTIL-AG-AG-TURN-022 | UTIL | [] | src/components/ag/AgentSessionContext.tsx | 66 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-020 | RB | BR-AG-STATE-001 | src/components/ag/AgentSessionContext.tsx | 83 | - |
| UTIL-AG-AG-TURN-023 | UTIL | [] | src/components/ag/AgentSessionsPanel.tsx | 67 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-021 | RB | BR-AG-UI-001 | src/components/ag/AgentSessionsPanel.tsx | 113 | - |
| BR-AG-UI-001-IO-AG-AG-TURN-062 | IO | BR-AG-UI-001 | src/components/ag/AgentVerificationPanel.tsx | 60 | - |
| UTIL-AG-AG-TURN-024 | UTIL | [] | src/components/ag/ByokSetupCard.tsx | 39 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-023 | RB | BR-AG-UI-001 | src/components/ag/Composer.tsx | 320 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-024 | RB | BR-AG-UI-001 | src/components/ag/DecisionBar.tsx | 35 | - |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-058, BR-AG-UI-001-EFFECT-AG-AG-TURN-058 | EFFECT | BR-SYS-STATE-007, BR-AG-UI-001 term_ref: TERM-AG-017 | src/components/ag/DecisionBar.tsx | 54 | - |
| UTIL-AG-AG-TURN-025 | UTIL | [] | src/components/ag/DeliverablesCard.tsx | 35 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-025 | RB | BR-AG-UI-001 | src/components/ag/EditQueueBar.tsx | 22 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-026 | RB | BR-AG-UI-001 | src/components/ag/InlineAssistPopover.tsx | 25 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-013 | RB | BR-AG-UI-001 term_ref: TERM-AG-011 | src/components/ag/MessageFlow.tsx | 12 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-014 | RB | BR-AG-UI-001 term_ref: TERM-AG-011 | src/components/ag/MessageList.tsx | 40 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-012 | RB | BR-AG-UI-001 term_ref: TERM-AG-011 | src/components/ag/MessageMarkdown.tsx | 25 | - |
| UTIL-AG-AG-TURN-013 | UTIL | [] | src/components/ag/MessageMath.tsx | 128 | - |
| UTIL-AG-AG-TURN-014 | UTIL | [] | src/components/ag/MessageMath.tsx | 210 | - |
| BR-AG-UI-001-EFFECT-AG-AG-TURN-111 | EFFECT | BR-AG-UI-001 | src/components/ag/MessageMath.tsx | 246 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-027 | RB | BR-AG-UI-001 | src/components/ag/ModelConfig.tsx | 44 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-028 | RB | BR-AG-UI-001 | src/components/ag/PlanCard.tsx | 18 | - |
| UTIL-AG-AG-TURN-026 | UTIL | [] | src/components/ag/QuestionDecisionCard.tsx | 24 | - |
| UTIL-AG-AG-TURN-027 | UTIL | [] | src/components/ag/SecretMask.tsx | 23 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-029 | RB | BR-AG-UI-001 | src/components/ag/TaskRunDock.tsx | 64 | - |
| UTIL-AG-AG-TURN-009 | UTIL | [] | src/components/ag/taskRunView.ts | 6 | - |
| UTIL-AG-AG-TURN-010 | UTIL | [] | src/components/ag/taskRunView.ts | 29 | - |
| UTIL-AG-AG-TURN-011 | UTIL | [] | src/components/ag/taskRunView.ts | 48 | - |
| UTIL-AG-AG-TURN-012 | UTIL | [] | src/components/ag/taskRunView.ts | 61 | - |
| UTIL-AG-AG-TURN-003 | UTIL | [] | src/components/ag/toolLabels.ts | 70 | - |
| UTIL-AG-AG-TURN-004 | UTIL | [] | src/components/ag/toolLabels.ts | 95 | - |
| UTIL-AG-AG-TURN-005 | UTIL | [] | src/components/ag/toolLabels.ts | 124 | - |
| UTIL-AG-AG-TURN-006 | UTIL | [] | src/components/ag/toolLabels.ts | 157 | - |
| UTIL-AG-AG-TURN-007 | UTIL | [] | src/components/ag/toolLabels.ts | 205 | - |
| UTIL-AG-AG-TURN-008 | UTIL | [] | src/components/ag/toolLabels.ts | 240 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-030 | RB | BR-AG-UI-001 | src/components/ag/useChatScrollFollow.ts | 13 | - |
| BR-AG-DATA-011-API-AG-AG-TURN-017 | API | BR-AG-DATA-011 | src/services/agAssistService.ts | 9 | - |
| BR-AG-DATA-011-QUERY-AG-AG-TURN-081 | QUERY | BR-AG-DATA-011 | src/services/agAssistService.ts | 33 | - |
| BR-AG-DATA-011-QUERY-AG-AG-TURN-082 | QUERY | BR-AG-DATA-011 | src/services/agAssistService.ts | 53 | - |
| BR-AG-DATA-011-API-AG-AG-TURN-096 | API | BR-AG-DATA-011 | src/services/agAssistService.ts | 67 | - |
| BR-AG-DATA-011-API-AG-AG-TURN-097 | API | BR-AG-DATA-011 | src/services/agAssistService.ts | 90 | - |
| BR-AG-DATA-011-EFFECT-AG-AG-TURN-128 | EFFECT | BR-AG-DATA-011 | src/services/agAssistService.ts | 213 | - |
| UTIL-AG-AG-TURN-015 | UTIL | [] | src/services/agContextCollector.ts | 27 | - |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-069 | QUERY | BR-AG-DATA-008 | src/services/agContextCollector.ts | 81 | - |
| BR-AG-DATA-008-DATA-AG-AG-TURN-041, BR-ED-DATA-008-DATA-AG-AG-TURN-041, BR-SYS-DATA-008-DATA-AG-AG-TURN-041 | DATA | BR-AG-DATA-008, BR-ED-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-020 | src/services/agContextCollector.ts | 134 | - |
| BR-SYS-DATA-012-API-AG-AG-TURN-020 | API | BR-SYS-DATA-012 | src/services/agContextCollector.ts | 222 | - |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-072 | QUERY | BR-AG-DATA-008 | src/services/agContextCollector.ts | 239 | - |
| UTIL-AG-AG-TURN-016 | UTIL | [] | src/services/agContextCollector.ts | 262 | - |
| UTIL-AG-AG-TURN-017 | UTIL | [] | src/services/agContextCollector.ts | 274 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-115 | EFFECT | BR-AG-STATE-001 | src/services/agContextCollector.ts | 299 | - |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-073 | QUERY | BR-AG-DATA-008 | src/services/agContextCollector.ts | 421 | - |
| BR-AG-DATA-008-DATA-AG-AG-TURN-054, BR-SYS-DATA-008-DATA-AG-AG-TURN-054 | DATA | BR-AG-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-020 | src/services/agContextCollector.ts | 451 | AG-TOOL |
| UTIL-AG-AG-TURN-018 | UTIL | [] | src/services/agContextCollector.ts | 579 | - |
| BR-AG-DATA-001-EFFECT-AG-AG-TURN-005 | EFFECT | BR-AG-DATA-001 term_ref: TERM-DOC-003, TERM-ED-008 | src/services/agContextCollector.ts | 662 | - |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-074 | QUERY | BR-AG-DATA-008 | src/services/agContextCollector.ts | 714 | - |
| UTIL-AG-AG-TURN-021 | UTIL | [] | src/services/agService.ts | 155 | - |
| BR-AG-STATE-004-API-AG-AG-TURN-014 | API | BR-AG-STATE-004 | src/services/agService.ts | 246 | - |
| BR-AG-STATE-004-API-AG-AG-TURN-015 | API | BR-AG-STATE-004 | src/services/agService.ts | 263 | - |
| BR-AG-STATE-004-API-AG-AG-TURN-016 | API | BR-AG-STATE-004 | src/services/agService.ts | 281 | - |
| BR-AG-PERSIST-001-API-AG-AG-TURN-001 | API | BR-AG-PERSIST-001 | src/services/agService.ts | 327 | - |
| BR-AG-STATE-002-API-AG-AG-TURN-011 | API | BR-AG-STATE-002 | src/services/agService.ts | 403 | - |
| BR-AG-STATE-002-EFFECT-AG-AG-TURN-123 | EFFECT | BR-AG-STATE-002 | src/services/agService.ts | 416 | - |
| BR-SYS-STATE-008-API-AG-AG-TURN-008 | API | BR-SYS-STATE-008 | src/services/agService.ts | 432 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-120 | EFFECT | BR-SYS-STATE-008 | src/services/agService.ts | 485 | - |
| BR-AG-STATE-004-EFFECT-AG-AG-TURN-126 | EFFECT | BR-AG-STATE-004 | src/services/agService.ts | 577 | - |
| BR-AG-STATE-004-EFFECT-AG-AG-TURN-127 | EFFECT | BR-AG-STATE-004 | src/services/agService.ts | 897 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-006, BR-AG-DATA-001-EFFECT-AG-AG-TURN-006 | EFFECT | BR-SYS-STATE-008, BR-AG-DATA-001 term_ref: TERM-AG-015, TERM-ED-008 | src/services/agService.ts | 982 | DE-DIFF, ED-EDIT |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-060 | EFFECT | BR-SYS-STATE-007, BR-SYS-STATE-008 term_ref: TERM-AG-017, TERM-AG-001 | src/services/agService.ts | 1098 | IPC-CALL |
| BR-AG-STATE-004-API-AG-AG-TURN-013 | API | BR-AG-STATE-004 | src/services/agService.ts | 1154 | - |
| BR-SYS-STATE-008-API-AG-AG-TURN-009 | API | BR-SYS-STATE-008 | src/services/agService.ts | 1333 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-121 | EFFECT | BR-SYS-STATE-008 | src/services/agService.ts | 1354 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-122 | EFFECT | BR-AG-STATE-001 | src/services/agService.ts | 1382 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-010 | API | BR-AG-STATE-001 | src/services/agService.ts | 1538 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-067, BR-SYS-STATE-007-QUERY-AG-AG-TURN-067 | QUERY | BR-AG-PERSIST-001, BR-SYS-STATE-007 | src/services/agService.ts | 1550 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-068, BR-SYS-STATE-007-QUERY-AG-AG-TURN-068 | QUERY | BR-AG-PERSIST-001, BR-SYS-STATE-007 | src/services/agService.ts | 1589 | IPC-CALL |
| BR-AG-STATE-001-API-AG-AG-TURN-002 | API | BR-AG-STATE-001 | src/services/agService.ts | 1660 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-095 | API | BR-AG-STATE-001 | src/services/agService.ts | 1702 | - |
| BR-AG-PERSIST-001-API-AG-AG-TURN-004 | API | BR-AG-PERSIST-001 | src/services/agService.ts | 1719 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-116 | EFFECT | BR-AG-STATE-001 | src/services/agService.ts | 1750 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-117 | EFFECT | BR-AG-STATE-001 | src/services/agService.ts | 1764 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-118 | EFFECT | BR-AG-STATE-001 | src/services/agService.ts | 1780 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-119 | EFFECT | BR-AG-STATE-001 | src/services/agService.ts | 1796 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-005 | API | BR-AG-STATE-001 | src/services/agService.ts | 1812 | - |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-035, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-035, BR-AG-STATE-001-EFFECT-AG-AG-TURN-035 | EFFECT | BR-AG-OBS-001, BR-SYS-STATE-007, BR-AG-STATE-001 term_ref: TERM-AG-001 | src/services/agService.ts | 1906 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-006 | API | BR-AG-STATE-001 | src/services/agService.ts | 3116 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-007 | API | BR-AG-STATE-001 | src/services/agService.ts | 3151 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-112 | EFFECT | BR-AG-STATE-001 | src/services/agWorkspaceRuntime.ts | 18 | - |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-070 | QUERY | BR-AG-STATE-001 | src/services/agWorkspaceRuntime.ts | 31 | - |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-071 | QUERY | BR-AG-STATE-001 | src/services/agWorkspaceRuntime.ts | 43 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-113 | EFFECT | BR-AG-STATE-001 | src/services/agWorkspaceRuntime.ts | 62 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-114 | EFFECT | BR-AG-STATE-001 | src/services/agWorkspaceRuntime.ts | 82 | - |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-078 | QUERY | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 154 | - |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-079 | QUERY | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 167 | - |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-080 | QUERY | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 183 | - |
| BR-SYS-DATA-003-API-AG-AG-TURN-012 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 305 | - |
| BR-SYS-DATA-003-EFFECT-AG-AG-TURN-124 | EFFECT | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 535 | - |
| BR-SYS-DATA-003-EFFECT-AG-AG-TURN-125 | EFFECT | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 673 | - |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-107 | GUARD | BR-AG-OBS-002 term_ref: TERM-AG-001 | src/services/feDevLog.ts | 75 | AG-VISUAL-WORKBENCH |
| BR-AG-OBS-003-EFFECT-AG-AG-TURN-108 | EFFECT | BR-AG-OBS-003 term_ref: TERM-AG-001 | src/services/feDevLog.ts | 121 | AG-VISUAL-WORKBENCH |
| BR-AG-OBS-003-EFFECT-AG-AG-TURN-110 | EFFECT | BR-AG-OBS-003 term_ref: TERM-AG-001 | src/services/feDevLog.ts | 140 | AG-VISUAL-WORKBENCH |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-109, BR-AG-OBS-003-EFFECT-AG-AG-TURN-109 | EFFECT | BR-AG-OBS-002, BR-AG-OBS-003 term_ref: TERM-AG-001 | src/services/feDevLog.ts | 157 | AG-VISUAL-WORKBENCH |
| BR-AG-PERSIST-002-QUERY-AG-AG-TURN-083 | QUERY | BR-AG-PERSIST-002 | src/store/agStore.ts | 122 | - |
| BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-129 | EFFECT | BR-AG-PERSIST-002 | src/store/agStore.ts | 150 | - |
| BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-130 | EFFECT | BR-AG-PERSIST-002 | src/store/agStore.ts | 172 | - |
| UTIL-AG-AG-TURN-019 | UTIL | [] | src/store/agStore.ts | 493 | - |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-075 | QUERY | BR-AG-STATE-001 | src/store/agStore.ts | 650 | - |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-076 | QUERY | BR-AG-STATE-001 | src/store/agStore.ts | 663 | - |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-059, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-059 | EFFECT | BR-SYS-STATE-007, BR-SYS-STATE-008 term_ref: TERM-AG-017 | src/store/agStore.ts | 951 | - |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042 | EFFECT | BR-AG-OBS-001, BR-AG-STATE-001, BR-SYS-STATE-007, BR-SYS-STATE-008 term_ref: TERM-AG-022 | src/store/agStore.ts | 1053 | - |
| UTIL-AG-AG-TURN-020 | UTIL | [] | src/store/agStore.ts | 1442 | - |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-077 | QUERY | BR-AG-STATE-001 | src/store/agStore.ts | 1483 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-015 | RB | BR-AG-STATE-001 | src/store/agStore.ts | 1519 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-016 | RB | BR-AG-STATE-001 | src/store/agStore.ts | 1532 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-032 | RB | BR-AG-UI-001 | src/store/assistStore.ts | 287 | - |
| UTIL-AG-AG-TURN-028 | UTIL | [] | src/store/modelStore.ts | 109 | - |
| BR-AG-UI-001-RB-AG-AG-TURN-031 | RB | BR-AG-UI-001 | src/store/modelStore.ts | 499 | - |
| BR-AG-DATA-020-DATA-AG-AG-TURN-001 | DATA | BR-AG-DATA-020 term_ref: TERM-REF-006, TERM-AG-031 | src-tauri/src/ag/attachments.rs | 488 | - |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-032 | DATA | BR-SYS-DATA-006 term_ref: TERM-SYS-002 | src-tauri/src/ag/bdocx_capabilities.rs | 1356 | - |
| BR-AG-DATA-001-GUARD-AG-AG-TOOL-044, BR-AG-DATA-008-GUARD-AG-AG-TOOL-044 | GUARD | BR-AG-DATA-001, BR-AG-DATA-008 term_ref: TERM-AG-020 | src-tauri/src/ag/blocks.rs | 238 | AG-TOOL |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-010, BR-DOC-DATA-003-QUERY-AG-AG-TURN-010 | QUERY | BR-AG-DATA-001, BR-DOC-DATA-003 term_ref: TERM-DOC-003, TERM-ED-001 | src-tauri/src/ag/blocks.rs | 671 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-086, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-086 | EFFECT | BR-AG-STATE-001, BR-SYS-STATE-007 | src-tauri/src/ag/cancel_settlement.rs | 8 | - |
| BR-AG-DATA-002-RB-AG-AG-TURN-092 | RB | BR-AG-DATA-002 term_ref: TERM-AG-001 | src-tauri/src/ag/compaction.rs | 47 | - |
| BR-AG-DATA-004-DATA-AG-AG-TURN-046, BR-AG-STATE-001-DATA-AG-AG-TURN-046 | DATA | BR-AG-DATA-004, BR-AG-STATE-001 term_ref: TERM-AG-012 | src-tauri/src/ag/context.rs | 63 | - |
| BR-AG-DATA-002-DATA-AG-AG-TURN-055, BR-AG-DATA-005-DATA-AG-AG-TURN-055 | DATA | BR-AG-DATA-002, BR-AG-DATA-005 | src-tauri/src/ag/context.rs | 257 | - |
| BR-AG-DATA-002-DATA-AG-AG-TURN-016 | DATA | BR-AG-DATA-002 | src-tauri/src/ag/context.rs | 499 | - |
| BR-AG-DATA-005-DATA-AG-AG-TURN-004 | DATA | BR-AG-DATA-005 | src-tauri/src/ag/context.rs | 592 | - |
| BR-AG-DATA-004-DATA-AG-AG-TURN-005 | DATA | BR-AG-DATA-004 term_ref: TERM-AG-005 | src-tauri/src/ag/context.rs | 723 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-098, BR-AG-STATE-002-RB-AG-AG-TURN-098 | RB | BR-AG-STATE-001, BR-AG-STATE-002 term_ref: TERM-AG-001, TERM-AG-002 | src-tauri/src/ag/core/engine.rs | 66 | - |
| BR-AG-STATE-001-DATA-AG-AG-TURN-093 | DATA | BR-AG-STATE-001 term_ref: TERM-AG-001 | src-tauri/src/ag/core/mod.rs | 7 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-094 | API | BR-AG-STATE-001 term_ref: TERM-AG-001 | src-tauri/src/ag/core/ports.rs | 11 | - |
| BR-AG-VERIFY-001-RB-AG-AG-TURN-099 | RB | BR-AG-VERIFY-001 term_ref: TERM-AG-001 | src-tauri/src/ag/core/replay.rs | 19 | - |
| BR-AG-STATE-001-RB-AG-AG-TURN-095 | RB | BR-AG-STATE-001 term_ref: TERM-AG-001 | src-tauri/src/ag/core/resilience.rs | 17 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-097 | EFFECT | BR-AG-STATE-001 term_ref: TERM-AG-001 | src-tauri/src/ag/core/steer.rs | 10 | - |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-104 | GUARD | BR-AG-OBS-002 term_ref: TERM-AG-001, TERM-CLOUD-003 | src-tauri/src/ag/dev_log.rs | 99 | AG-ACTION-ENGINE, AG-ASSIST |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105 | EFFECT | BR-AG-OBS-002, BR-AG-OBS-003 term_ref: TERM-AG-001, TERM-AG-002, TERM-AG-022 | src-tauri/src/ag/dev_log.rs | 565 | AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-030 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-009 | src-tauri/src/ag/history.rs | 232 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-002 | QUERY | BR-AG-PERSIST-001 term_ref: TERM-AG-009 | src-tauri/src/ag/history.rs | 314 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-AG-009 | src-tauri/src/ag/history.rs | 366 | - |
| BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048 | GUARD | BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-009, TERM-AG-022 | src-tauri/src/ag/history.rs | 428 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-046 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-AG-009, TERM-AG-022 | src-tauri/src/ag/history.rs | 460 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-003 | QUERY | BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-AG-009 | src-tauri/src/ag/history.rs | 524 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-031 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-AG-009 | src-tauri/src/ag/history.rs | 587 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-005 | QUERY | BR-AG-PERSIST-001 term_ref: TERM-AG-001 | src-tauri/src/ag/history.rs | 643 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-007 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-001 | src-tauri/src/ag/history.rs | 681 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-008 | EFFECT | BR-AG-PERSIST-001 term_ref: TERM-AG-001 | src-tauri/src/ag/history.rs | 723 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-020 | QUERY | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 7 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-021 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 23 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-022 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 72 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-023 | QUERY | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 111 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-047, BR-SYS-STATE-007-QUERY-AG-AG-TURN-047 | QUERY | BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-022 | src-tauri/src/ag/history_routes.rs | 131 | - |
| BR-AG-PERSIST-001-API-AG-AG-TURN-025 | API | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 168 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-026 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 186 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-024 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 225 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-043 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 561 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-041 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 717 | - |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-049 | EFFECT | BR-AG-PERSIST-001 | src-tauri/src/ag/history_routes.rs | 823 | - |
| BR-AG-DATA-018-API-AG-AG-TURN-090, BR-AG-STATE-006-API-AG-AG-TURN-090 | API | BR-AG-DATA-018, BR-AG-STATE-006 | src-tauri/src/ag/html_ude_tools.rs | 24 | SYS-UI-BRIDGE |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | BR-AG-DATA-001, BR-AG-DATA-005, BR-AST-DATA-002, BR-AST-DATA-003 term_ref: TERM-AG-001, TERM-AST-003 | src-tauri/src/ag/memory_assembly.rs | 301 | AST-MEMORY |
| BR-AG-DATA-004-GUARD-AG-AG-TURN-047, BR-AG-STATE-001-GUARD-AG-AG-TURN-047 | GUARD | BR-AG-DATA-004, BR-AG-STATE-001 term_ref: TERM-AG-012 | src-tauri/src/ag/model_output.rs | 1100 | - |
| BR-AG-DATA-002-RB-AG-AG-TURN-102 | RB | BR-AG-DATA-002 term_ref: TERM-AG-001, TERM-AG-033, TERM-AG-034, TERM-AG-035 | src-tauri/src/ag/prompt_packs.rs | 21 | - |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | BR-AG-DATA-001, BR-AG-DATA-002, BR-AG-DATA-004, BR-AG-DATA-005, BR-AG-DATA-008 term_ref: TERM-AG-005, TERM-AG-020 | src-tauri/src/ag/prompt_runtime.rs | 739 | - |
| BR-AG-DATA-001-RB-AG-AG-TURN-017 | RB | BR-AG-DATA-001 term_ref: TERM-REF-003 | src-tauri/src/ag/reference_runtime.rs | 170 | - |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-029 | QUERY | BR-AG-DATA-001 | src-tauri/src/ag/reference_runtime.rs | 330 | - |
| BR-AG-DATA-002-DATA-AG-AG-TURN-120 | DATA | BR-AG-DATA-002 term_ref: TERM-AG-001 | src-tauri/src/ag/skill_registry.rs | 270 | - |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | BR-AG-DATA-003, BR-SYS-STATE-007, BR-SYS-STATE-008 term_ref: TERM-AG-019, TERM-AG-001, TERM-AG-015, TERM-REF-003 | src-tauri/src/ag/target_set.rs | 32 | AG-TOOL |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-002, BR-SYS-PERSIST-001-EFFECT-AG-AG-TARGETSET-002 | EFFECT | BR-AG-DATA-003, BR-SYS-PERSIST-001 term_ref: TERM-AG-019, TERM-AG-015 | src-tauri/src/ag/target_set.rs | 224 | AG-TOOL, DATA-MIGRATE |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-003 | EFFECT | BR-AG-DATA-003 term_ref: TERM-AG-019, TERM-AG-015 | src-tauri/src/ag/target_set.rs | 267 | AG-TOOL |
| BR-SYS-STATE-008-EFFECT-AG-AG-TASK-002 | EFFECT | BR-SYS-STATE-008 term_ref: TERM-AG-015, TERM-AG-018 | src-tauri/src/ag/task.rs | 84 | AG-TOOL |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-032, BR-AG-DATA-001-EFFECT-AG-AG-TURN-032 | EFFECT | BR-SYS-STATE-008, BR-AG-DATA-001 term_ref: TERM-AG-015, TERM-ED-008 | src-tauri/src/ag/task.rs | 176 | DE-DIFF, ED-EDIT |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-005, BR-AG-DATA-001-GUARD-AG-AG-TURN-005 | GUARD | BR-SYS-STATE-008, BR-AG-DATA-001 term_ref: TERM-AG-015, TERM-ED-008 | src-tauri/src/ag/task.rs | 235 | DE-DIFF, ED-EDIT |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-006, BR-AG-DATA-001-GUARD-AG-AG-TURN-006 | GUARD | BR-SYS-STATE-008, BR-AG-DATA-001 term_ref: TERM-AG-015, TERM-ED-008 | src-tauri/src/ag/task.rs | 353 | ED-EDIT |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001 | EFFECT | BR-SYS-STATE-008, BR-AG-DATA-003 term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019 | src-tauri/src/ag/task.rs | 1281 | AG-TOOL |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002 | EFFECT | BR-SYS-STATE-008, BR-AG-DATA-003 term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019 | src-tauri/src/ag/task.rs | 1356 | AG-TOOL |
| BR-AG-DATA-004-QUERY-AG-AG-TURN-052, BR-SYS-STATE-008-QUERY-AG-AG-TURN-052 | QUERY | BR-AG-DATA-004, BR-SYS-STATE-008 term_ref: TERM-AG-017, TERM-AG-015 | src-tauri/src/ag/task.rs | 1526 | WS-OPERATION |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-047, BR-AG-STATE-001-EFFECT-AG-AG-TURN-047, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-047 | EFFECT | BR-SYS-STATE-007, BR-AG-STATE-001, BR-AG-PERSIST-001 term_ref: TERM-AG-015 | src-tauri/src/ag/task.rs | 1656 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033, BR-AG-STATE-001-EFFECT-AG-AG-TURN-033 | EFFECT | BR-SYS-STATE-008, BR-AG-STATE-001 term_ref: TERM-AG-015 | src-tauri/src/ag/task.rs | 1726 | - |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-004 | GUARD | BR-SYS-STATE-008 term_ref: TERM-AG-015, TERM-AG-018 | src-tauri/src/ag/task.rs | 1820 | AG-TOOL |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-003 | GUARD | BR-SYS-STATE-008 term_ref: TERM-AG-015, TERM-AG-018 | src-tauri/src/ag/task.rs | 1844 | AG-TOOL |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | BR-SYS-STATE-008, BR-AG-PERSIST-001 term_ref: TERM-AG-015, TERM-AG-016, TERM-AG-018, TERM-AG-022 | src-tauri/src/ag/task.rs | 1997 | - |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-037 | EFFECT | BR-AG-DATA-003 term_ref: TERM-AG-015, TERM-AG-019, TERM-WS-003 | src-tauri/src/ag/task_runtime.rs | 16 | WS-OPERATION |
| BR-SYS-STATE-008-QUERY-AG-AG-TURN-025 | QUERY | BR-SYS-STATE-008 term_ref: TERM-AG-015 | src-tauri/src/ag/task_runtime.rs | 46 | - |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-103, BR-AG-DATA-003-EFFECT-AG-AG-TURN-103 | EFFECT | BR-SYS-STATE-008, BR-AG-DATA-003 term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019 | src-tauri/src/ag/task_runtime.rs | 80 | - |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | BR-AG-STATE-002, BR-AG-DATA-003, BR-SYS-STATE-008, BR-WS-STATE-003, BR-WS-PERSIST-003, BR-WS-OBS-002 term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019, TERM-WS-003 | src-tauri/src/ag/task_runtime.rs | 198 | AG-TOOL, WS-OPERATION |
| BR-AG-STATE-001-API-AG-AG-TURN-070, BR-AG-PERSIST-001-API-AG-AG-TURN-070 | API | BR-AG-STATE-001, BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-WS-004 | src-tauri/src/ag/task_runtime.rs | 815 | WS-OPERATION |
| BR-SYS-STATE-008-QUERY-AG-AG-TURN-027 | QUERY | BR-SYS-STATE-008 term_ref: TERM-AG-015, TERM-AG-018 | src-tauri/src/ag/task_runtime.rs | 865 | - |
| BR-AG-DATA-002-DATA-AG-AG-TURN-091 | DATA | BR-AG-DATA-002 term_ref: TERM-AG-001 | src-tauri/src/ag/token_meter.rs | 12 | - |
| BR-AG-OBS-001-DATA-AG-AG-TOOL-043, BR-AG-DATA-008-DATA-AG-AG-TOOL-043, BR-SYS-DATA-008-DATA-AG-AG-TOOL-043 | DATA | BR-AG-OBS-001, BR-AG-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-020, TERM-AG-023 | src-tauri/src/ag/tool_exec.rs | 281 | AG-TOOL |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039 | DATA | BR-AG-STATE-002, BR-AG-DATA-004 term_ref: TERM-AG-013, TERM-AG-014, TERM-AG-019 | src-tauri/src/ag/tool_registry.rs | 211 | AG-TOOL |
| BR-AG-STATE-001-RB-AG-AG-TURN-001, BR-SYS-STATE-007-RB-AG-AG-TURN-001 | RB | BR-AG-STATE-001, BR-SYS-STATE-007 | src-tauri/src/ag/turn.rs | 112 | - |
| BR-AG-VERIFY-001-GUARD-AG-AG-TURN-020 | GUARD | BR-AG-VERIFY-001 | src-tauri/src/ag/turn.rs | 160 | - |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034 | GUARD | BR-SYS-STATE-007, BR-AG-STATE-001 term_ref: TERM-AG-001, TERM-AG-015, TERM-AG-019 | src-tauri/src/ag/turn_control.rs | 131 | - |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-034, BR-AG-STATE-001-EFFECT-AG-AG-TURN-034 | EFFECT | BR-SYS-STATE-007, BR-AG-STATE-001 term_ref: TERM-AG-001, TERM-AG-015 | src-tauri/src/ag/turn_control.rs | 347 | - |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-036, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-036 | EFFECT | BR-AG-DATA-003, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-019 | src-tauri/src/ag/turn_control.rs | 522 | - |
| BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019 | API | BR-AG-STATE-001, BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-022 | src-tauri/src/ag/turn_control.rs | 767 | - |
| BR-SYS-STATE-008-API-AG-AG-TURN-003, BR-AG-DATA-001-API-AG-AG-TURN-003 | API | BR-SYS-STATE-008, BR-AG-DATA-001 term_ref: TERM-AG-015, TERM-ED-008 | src-tauri/src/ag/turn_control.rs | 857 | DE-DIFF, ED-EDIT |
| BR-AG-STATE-001-IO-AG-AG-TURN-100 | IO | BR-AG-STATE-001 term_ref: TERM-AG-001 | src-tauri/src/ag/turn_core_adapter.rs | 56 | - |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-106, BR-AG-OBS-003-GUARD-AG-AG-TURN-106 | GUARD | BR-AG-OBS-002, BR-AG-OBS-003 term_ref: TERM-AG-001, TERM-AG-002, TERM-AG-022 | src-tauri/src/ag/turn_events.rs | 24 | AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | BR-AG-OBS-001, BR-AG-STATE-001, BR-AG-STATE-002, BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-002, TERM-AG-022, TERM-AG-023 | src-tauri/src/ag/turn_events.rs | 574 | AG-TOOL |
| BR-AG-DATA-005-IO-AG-AG-TURN-056, BR-AG-OBS-001-IO-AG-AG-TURN-056 | IO | BR-AG-DATA-005, BR-AG-OBS-001 | src-tauri/src/ag/turn_events.rs | 845 | - |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-045, BR-SYS-STATE-007-QUERY-AG-AG-TURN-045 | QUERY | BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-022 | src-tauri/src/ag/turn_events.rs | 1061 | - |
| BR-AG-OBS-001-QUERY-AG-AG-TURN-048, BR-AG-PERSIST-001-QUERY-AG-AG-TURN-048, BR-SYS-DATA-008-QUERY-AG-AG-TURN-048 | QUERY | BR-AG-OBS-001, BR-AG-PERSIST-001, BR-SYS-DATA-008 term_ref: TERM-AG-023 | src-tauri/src/ag/turn_events.rs | 1116 | AG-TOOL |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-069, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-069 | EFFECT | BR-AG-STATE-001, BR-AG-PERSIST-001 term_ref: TERM-AG-001, TERM-WS-004 | src-tauri/src/ag/turn_events.rs | 1382 | WS-OPERATION |
| BR-ENT-VERIFY-001-GUARD-AG-AG-TURN-101, BR-AG-DATA-002-GUARD-AG-AG-TURN-101 | GUARD | BR-ENT-VERIFY-001, BR-AG-DATA-002 term_ref: TERM-AG-001 | src-tauri/src/ag/turn_loop_budget.rs | 445 | - |
| BR-AG-VERIFY-001-RB-AG-AG-TURN-076 | RB | BR-AG-VERIFY-001 | src-tauri/src/ag/turn_loop_provider.rs | 6 | - |
| BR-AG-VERIFY-001-EFFECT-AG-AG-TURN-077 | EFFECT | BR-AG-VERIFY-001 | src-tauri/src/ag/turn_loop_provider.rs | 125 | - |
| BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031 | DATA | BR-AG-DATA-002, BR-AG-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-005, TERM-AG-020 | src-tauri/src/ag/turn_prompt.rs | 171 | - |
| BR-AG-DATA-001-DATA-AG-AG-TURN-030 | DATA | BR-AG-DATA-001 term_ref: TERM-REF-003 | src-tauri/src/ag/turn_reference.rs | 63 | - |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-053, BR-SYS-STATE-007-GUARD-AG-AG-TURN-053 | GUARD | BR-AG-DATA-008, BR-SYS-STATE-007 term_ref: TERM-AG-020 | src-tauri/src/ag/turn_runtime.rs | 91 | AG-TOOL |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-037 | GUARD | BR-SYS-STATE-007 term_ref: TERM-AG-013 | src-tauri/src/ag/turn_runtime.rs | 493 | AG-TOOL |
| BR-AG-DATA-004-GUARD-AG-AG-TURN-049 | GUARD | BR-AG-DATA-004 term_ref: TERM-AG-001 | src-tauri/src/ag/turn_runtime.rs | 515 | - |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-042, BR-ED-DATA-008-GUARD-AG-AG-TURN-042, BR-SYS-DATA-008-GUARD-AG-AG-TURN-042 | GUARD | BR-AG-DATA-008, BR-ED-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-020 | src-tauri/src/ag/turn_runtime.rs | 544 | - |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-052, BR-SYS-DATA-008-GUARD-AG-AG-TURN-052 | GUARD | BR-AG-DATA-008, BR-SYS-DATA-008 term_ref: TERM-AG-020 | src-tauri/src/ag/turn_runtime.rs | 825 | - |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | BR-AG-OBS-001, BR-AG-STATE-001, BR-AG-STATE-004, BR-AG-DATA-008, BR-ED-DATA-008, BR-SYS-STATE-007, BR-SYS-DATA-008 term_ref: TERM-AG-001, TERM-AG-012, TERM-AG-013, TERM-AG-014, TERM-AG-015, TERM-AG-016, TERM-AG-020, TERM-AG-023 | src-tauri/src/ag/turn_runtime.rs | 1011 | AG-TOOL |
| BR-AG-DATA-004-DATA-AG-AG-TURN-062 | DATA | BR-AG-DATA-004 | src-tauri/src/ag/turn_tool_loop.rs | 138 | - |
| BR-AG-STATE-005-EFFECT-AG-AG-TURN-071 | EFFECT | BR-AG-STATE-005 | src-tauri/src/ag/turn_tool_loop.rs | 686 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-074 | EFFECT | BR-AG-STATE-001 | src-tauri/src/ag/turn_tool_loop.rs | 1061 | - |
| BR-AG-DATA-008-EFFECT-AG-AG-TURN-073 | EFFECT | BR-AG-DATA-008 | src-tauri/src/ag/turn_tool_loop.rs | 1098 | - |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-075 | EFFECT | BR-AG-STATE-001 | src-tauri/src/ag/turn_tool_loop.rs | 1913 | - |
| BR-AG-STATE-005-EFFECT-AG-AG-TURN-079, BR-AG-OBS-001-EFFECT-AG-AG-TURN-079 | EFFECT | BR-AG-STATE-005, BR-AG-OBS-001 | src-tauri/src/ag/turn_tool_loop.rs | 2023 | - |
| BR-AG-STATE-001-RB-AG-AG-TOOL-085, BR-AG-STATE-002-RB-AG-AG-TOOL-085 | RB | BR-AG-STATE-001, BR-AG-STATE-002 | src-tauri/src/ag/turn_tool_loop.rs | 2899 | AG-TOOL |
| BR-AG-STATE-002-RB-AG-AG-TOOL-072 | RB | BR-AG-STATE-002 term_ref: TERM-AG-014, TERM-AG-015, TERM-AG-016, TERM-AG-020 | src-tauri/src/ag/turn_tool_loop.rs | 2987 | AG-TOOL |
| BR-AG-STATE-002-RB-AG-AG-TOOL-018 | RB | BR-AG-STATE-002 term_ref: TERM-AG-014, TERM-AG-015, TERM-AG-016, TERM-AG-020 | src-tauri/src/ag/turn_tool_loop.rs | 3065 | AG-TOOL |
| BR-AG-OBS-001-API-AG-AG-TURN-061, BR-AG-STATE-001-API-AG-AG-TURN-061 | API | BR-AG-OBS-001, BR-AG-STATE-001 | src-tauri/src/ag/verification.rs | 1267 | - |
| BR-AG-DATA-020-EFFECT-AG-AG-TURN-002, BR-AG-STATE-006-EFFECT-AG-AG-TURN-002 | EFFECT | BR-AG-DATA-020, BR-AG-STATE-006 term_ref: TERM-AG-037 | src-tauri/src/ag/vision_observer.rs | 420 | AG-VISUAL-WORKBENCH |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-004 | QUERY | BR-AG-PERSIST-001 term_ref: TERM-AG-001 | src-tauri/src/de/routes.rs | 1592 | - |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | BR-AG-OBS-001, BR-AG-STATE-001, BR-AG-STATE-002, BR-AG-PERSIST-001, BR-SYS-STATE-007 term_ref: TERM-AG-001, TERM-AG-002, TERM-AG-021, TERM-AG-022 | src-tauri/src/ipc/mod.rs | 141 | AG-TOOL |

#### AG-VISUAL-WORKBENCH

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-AG-VERIFY-002-GUARD-AG-AG-VISUAL-WORKBENCH-001 | GUARD | BR-AG-VERIFY-002 term_ref: TERM-AG-024, TERM-AG-025 | src-tauri/src/ag/ui_tools.rs | 68 | - |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-002 | API | BR-AG-DATA-017 term_ref: TERM-AG-024 | src-tauri/src/ag/ui_tools.rs | 166 | - |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-003 | API | BR-AG-DATA-017 term_ref: TERM-AG-025 | src-tauri/src/ag/ui_tools.rs | 410 | - |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-005, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-005 | API | BR-AG-DATA-017, BR-AG-VERIFY-002 term_ref: TERM-AG-026 | src-tauri/src/ag/ui_tools.rs | 498 | - |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-006, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-006 | API | BR-AG-DATA-017, BR-AG-VERIFY-002 term_ref: TERM-SYS-004 | src-tauri/src/ag/ui_tools.rs | 713 | - |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-007, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-007 | API | BR-AG-DATA-017, BR-AG-VERIFY-002 term_ref: TERM-SYS-003 | src-tauri/src/ag/ui_tools.rs | 765 | - |
| BR-AG-STATE-006-EFFECT-AG-AG-VISUAL-WORKBENCH-005 | EFFECT | BR-AG-STATE-006 term_ref: TERM-AG-037 | src-tauri/src/ag/vision_observer.rs | 381 | - |
| BR-AG-STATE-006-RB-AG-AG-VISUAL-WORKBENCH-004 | RB | BR-AG-STATE-006 term_ref: TERM-AG-027 | src-tauri/src/ag/visual_self_check.rs | 194 | - |

#### APP-CLOSE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-SYS-STATE-006-RB-SYS-APP-CLOSE-011 | RB | BR-SYS-STATE-006 | src/components/shell/CloseConfirmDialog.tsx | 18 | - |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-012 | RB | BR-SYS-STATE-004 | src/components/shell/WorkspaceSaveAll.tsx | 12 | - |
| BR-SYS-STATE-004-QUERY-SYS-APP-CLOSE-013 | QUERY | BR-SYS-STATE-004 | src/services/closeService.ts | 81 | - |
| BR-SYS-STATE-004-API-SYS-APP-CLOSE-016 | API | BR-SYS-STATE-004 | src/services/closeService.ts | 164 | - |
| BR-SYS-STATE-004-EFFECT-SYS-APP-CLOSE-026 | EFFECT | BR-SYS-STATE-004 | src/services/closeService.ts | 204 | - |
| BR-SYS-STATE-006-API-SYS-APP-CLOSE-017 | API | BR-SYS-STATE-006 | src/services/closeService.ts | 220 | - |
| BR-SYS-STATE-006-EFFECT-SYS-APP-CLOSE-001 | EFFECT | BR-SYS-STATE-006 | src/services/closeService.ts | 309 | - |
| BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-003 | GUARD | BR-SYS-STATE-004 | src/shell/App.tsx | 254 | - |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-013 | RB | BR-SYS-STATE-004 | src/store/closeStore.ts | 98 | - |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-014 | RB | BR-SYS-STATE-004 | src/store/tabsStore.ts | 216 | - |
| BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-004 | GUARD | BR-SYS-STATE-004 | src-tauri/src/lib.rs | 936 | - |
| BR-SYS-STATE-004-QUERY-SYS-APP-CLOSE-001 | QUERY | BR-SYS-STATE-004 | src-tauri/src/workspace/routes.rs | 1557 | - |
| BR-SYS-STATE-004-EFFECT-SYS-APP-CLOSE-002 | EFFECT | BR-SYS-STATE-004 | src-tauri/src/workspace/routes.rs | 1630 | - |

#### AST-MEMORY

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-RB-WS-AST-MEMORY-028, BR-AST-DATA-003-RB-WS-AST-MEMORY-028, BR-AST-DATA-004-RB-WS-AST-MEMORY-028 | RB | BR-SYS-DATA-007, BR-AST-DATA-003, BR-AST-DATA-004 | src/components/ws/MemoryPanel.tsx | 62 | - |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-950, BR-AST-DATA-003-API-AST-AST-MEMORY-950 | API | BR-SYS-DATA-007, BR-AST-DATA-003 term_ref: TERM-AST-002, TERM-AST-003 | src/services/astService.ts | 24 | - |
| BR-AST-DATA-001-API-AST-AST-MEMORY-951, BR-AST-DATA-004-API-AST-AST-MEMORY-951 | API | BR-AST-DATA-001, BR-AST-DATA-004 term_ref: TERM-AST-002, TERM-AST-003 | src/services/astService.ts | 37 | - |
| BR-AST-STATE-001-API-AST-AST-MEMORY-952, BR-AST-DATA-004-API-AST-AST-MEMORY-952 | API | BR-AST-STATE-001, BR-AST-DATA-004 term_ref: TERM-AST-002, TERM-AST-003 | src/services/astService.ts | 54 | - |
| BR-AST-DATA-002-API-AST-AST-MEMORY-953, BR-AST-DATA-003-API-AST-AST-MEMORY-953 | API | BR-AST-DATA-002, BR-AST-DATA-003 term_ref: TERM-AST-003 | src/services/astService.ts | 67 | - |
| BR-AST-STATE-001-API-AST-AST-MEMORY-954, BR-AST-DATA-003-API-AST-AST-MEMORY-954 | API | BR-AST-STATE-001, BR-AST-DATA-003 term_ref: TERM-AST-002, TERM-AST-003 | src/services/astService.ts | 80 | - |
| BR-AST-STATE-002-API-AST-AST-MEMORY-955 | API | BR-AST-STATE-002 term_ref: TERM-AST-004 | src/services/astService.ts | 105 | - |
| BR-AST-DATA-004-API-AST-AST-MEMORY-956 | API | BR-AST-DATA-004 term_ref: TERM-AST-002 | src/services/astService.ts | 126 | - |
| BR-AST-STATE-001-RB-AST-AST-MEMORY-001 | RB | BR-AST-STATE-001 | src-tauri/src/ast/capture.rs | 63 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-910, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-910 | EFFECT | BR-AST-STATE-001, BR-AST-DATA-004 | src-tauri/src/ast/capture.rs | 98 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-911, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-911 | EFFECT | BR-AST-STATE-001, BR-AST-DATA-004 | src-tauri/src/ast/capture.rs | 280 | - |
| BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-915 | EFFECT | BR-AST-DATA-004 | src-tauri/src/ast/capture.rs | 360 | - |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-912, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-912 | EFFECT | BR-AST-DATA-002, BR-AST-DATA-004 | src-tauri/src/ast/capture.rs | 412 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-913 | EFFECT | BR-AST-STATE-001 | src-tauri/src/ast/capture.rs | 446 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-914 | EFFECT | BR-AST-STATE-001 | src-tauri/src/ast/capture.rs | 469 | - |
| BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-966 | EFFECT | BR-AST-STATE-002 term_ref: TERM-AST-004, TERM-AST-005 | src-tauri/src/ast/reclassify.rs | 139 | - |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940 | API | BR-SYS-DATA-007, BR-AST-DATA-001, BR-AST-DATA-003 term_ref: TERM-AST-002, TERM-AST-003 | src-tauri/src/ast/routes.rs | 62 | REF-INJECT, IPC-CALL |
| BR-AST-DATA-001-API-AST-AST-MEMORY-941, BR-AST-DATA-003-API-AST-AST-MEMORY-941, BR-AST-DATA-004-API-AST-AST-MEMORY-941 | API | BR-AST-DATA-001, BR-AST-DATA-003, BR-AST-DATA-004 term_ref: TERM-AST-003 | src-tauri/src/ast/routes.rs | 110 | IPC-CALL |
| BR-AST-STATE-001-API-AST-AST-MEMORY-942, BR-AST-DATA-004-API-AST-AST-MEMORY-942 | API | BR-AST-STATE-001, BR-AST-DATA-004 | src-tauri/src/ast/routes.rs | 160 | IPC-CALL |
| BR-AST-DATA-002-API-AST-AST-MEMORY-943, BR-AST-DATA-003-API-AST-AST-MEMORY-943 | API | BR-AST-DATA-002, BR-AST-DATA-003 | src-tauri/src/ast/routes.rs | 197 | IPC-CALL |
| BR-AST-STATE-001-API-AST-AST-MEMORY-944, BR-AST-DATA-003-API-AST-AST-MEMORY-944 | API | BR-AST-STATE-001, BR-AST-DATA-003 | src-tauri/src/ast/routes.rs | 234 | IPC-CALL |
| BR-AST-DATA-004-API-AST-AST-MEMORY-945 | API | BR-AST-DATA-004 | src-tauri/src/ast/routes.rs | 291 | IPC-CALL |
| BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-967 | EFFECT | BR-AST-STATE-002 term_ref: TERM-AST-004 | src-tauri/src/ast/routes.rs | 329 | - |
| BR-AST-DATA-005-QUERY-AST-AST-MEMORY-960 | QUERY | BR-AST-DATA-005 term_ref: TERM-AST-004 | src-tauri/src/ast/session.rs | 50 | - |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-961, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-961 | EFFECT | BR-AST-DATA-005, BR-AST-DATA-004 term_ref: TERM-AST-004 | src-tauri/src/ast/session.rs | 86 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-962, BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-962 | EFFECT | BR-AST-STATE-001, BR-AST-DATA-005 term_ref: TERM-AST-004 | src-tauri/src/ast/session.rs | 229 | - |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-963 | EFFECT | BR-AST-DATA-005 term_ref: TERM-AST-004 | src-tauri/src/ast/session.rs | 253 | - |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-964 | EFFECT | BR-AST-DATA-005 term_ref: TERM-AST-004 | src-tauri/src/ast/session.rs | 353 | - |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-901, BR-AST-DATA-002-QUERY-AST-AST-MEMORY-901 | QUERY | BR-AST-DATA-001, BR-AST-DATA-002 | src-tauri/src/ast/store.rs | 26 | - |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-902 | QUERY | BR-AST-DATA-001 | src-tauri/src/ast/store.rs | 59 | - |
| BR-SYS-DATA-007-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-001-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-903 | QUERY | BR-SYS-DATA-007, BR-AST-DATA-001, BR-AST-DATA-004 term_ref: TERM-AST-002 | src-tauri/src/ast/store.rs | 81 | REF-INJECT |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-904, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-904 | QUERY | BR-AST-DATA-001, BR-AST-DATA-004 | src-tauri/src/ast/store.rs | 100 | - |
| BR-AST-DATA-002-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-003-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-005-QUERY-AST-AST-MEMORY-920 | QUERY | BR-AST-DATA-002, BR-AST-DATA-003, BR-AST-DATA-005 | src-tauri/src/ast/supply.rs | 35 | - |
| BR-AST-DATA-006-RB-AST-AST-MEMORY-965 | RB | BR-AST-DATA-006 term_ref: TERM-AST-005 | src-tauri/src/ast/tier_guard.rs | 72 | - |
| BR-AST-DATA-003-QUERY-AST-AST-MEMORY-930 | QUERY | BR-AST-DATA-003 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 51 | - |
| BR-AST-DATA-003-QUERY-AST-AST-MEMORY-931, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-931 | QUERY | BR-AST-DATA-003, BR-AST-DATA-004 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 81 | - |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-932, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-932 | EFFECT | BR-AST-DATA-003, BR-AST-DATA-004 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 141 | - |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-933, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-933 | EFFECT | BR-AST-DATA-003, BR-AST-DATA-004 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 249 | - |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-934, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-934 | EFFECT | BR-AST-DATA-002, BR-AST-DATA-003 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 321 | - |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-935, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-935 | EFFECT | BR-AST-STATE-001, BR-AST-DATA-003 term_ref: TERM-AST-003 | src-tauri/src/ast/user.rs | 349 | - |

#### CBT-BUILD

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-CBT-DATA-001-DATA-CBT-CBT-BUILD-001 | DATA | BR-CBT-DATA-001 | src-tauri/src/cbt/apply.rs | 12 | - |
| BR-CBT-DATA-001-DATA-CBT-CBT-BUILD-002 | DATA | BR-CBT-DATA-001 | src-tauri/src/cbt/apply.rs | 37 | - |
| BR-CBT-STATE-001-RB-CBT-CBT-BUILD-002 | RB | BR-CBT-STATE-001 | src-tauri/src/cbt/build.rs | 59 | - |
| BR-CBT-PERSIST-001-EFFECT-CBT-CBT-BUILD-001 | EFFECT | BR-CBT-PERSIST-001 | src-tauri/src/cbt/build.rs | 99 | - |
| BR-CBT-PERSIST-001-QUERY-CBT-CBT-BUILD-001 | QUERY | BR-CBT-PERSIST-001 | src-tauri/src/cbt/build.rs | 128 | - |
| BR-CBT-STATE-002-GUARD-CBT-CBT-BUILD-001 | GUARD | BR-CBT-STATE-002 | src-tauri/src/cbt/takeover.rs | 35 | - |
| BR-CBT-STATE-002-RB-CBT-CBT-BUILD-001 | RB | BR-CBT-STATE-002 | src-tauri/src/cbt/takeover.rs | 54 | - |

#### CLOUD-AUTH

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-006 | RB | BR-ACCT-STATE-001 | src/components/settings/AccountSettingsView.tsx | 44 | - |
| UTIL-ACCT-CLOUD-AUTH-001 | UTIL | [] | src/services/acctPortal.ts | 19 | - |
| UTIL-ACCT-CLOUD-AUTH-002 | UTIL | [] | src/services/acctPortal.ts | 47 | - |
| UTIL-ACCT-CLOUD-AUTH-003 | UTIL | [] | src/services/acctPortal.ts | 60 | - |
| BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-005 | QUERY | BR-ACCT-STATE-001 | src/services/acctService.ts | 29 | - |
| BR-ACCT-DATA-001-API-ACCT-CLOUD-AUTH-001 | API | BR-ACCT-DATA-001 | src/services/acctService.ts | 42 | - |
| BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-002 | API | BR-ACCT-STATE-001 | src/services/acctService.ts | 67 | - |
| BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-003 | API | BR-ACCT-STATE-001 | src/services/acctService.ts | 80 | - |
| BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-008 | EFFECT | BR-ACCT-STATE-001 | src/services/ipcClient.ts | 38 | - |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-007 | RB | BR-ACCT-STATE-001 | src/store/acctStore.ts | 237 | - |
| BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004 | QUERY | BR-ACCT-STATE-001 | src-tauri/src/acct/commands.rs | 19 | - |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005, BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005 | RB | BR-ACCT-STATE-001, BR-ACCT-DATA-002 | src-tauri/src/acct/commands.rs | 32 | - |
| BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007, BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007 | EFFECT | BR-ACCT-STATE-001, BR-ACCT-DATA-001 | src-tauri/src/acct/commands.rs | 74 | - |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-001 | RB | BR-ACCT-STATE-001 | src-tauri/src/acct/session.rs | 24 | - |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-001 | GUARD | BR-ACCT-STATE-001 | src-tauri/src/acct/session.rs | 38 | - |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-002 | GUARD | BR-ACCT-STATE-001 | src-tauri/src/acct/session.rs | 52 | - |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-003 | GUARD | BR-ACCT-STATE-001 | src-tauri/src/acct/session.rs | 70 | - |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-001 | EFFECT | BR-ACCT-DATA-001 | src-tauri/src/acct/token.rs | 152 | - |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-002 | EFFECT | BR-ACCT-DATA-001 | src-tauri/src/acct/token.rs | 173 | - |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-003 | EFFECT | BR-ACCT-DATA-001 | src-tauri/src/acct/token.rs | 195 | - |
| BR-SYS-STATE-001-RB-SYS-CLOUD-AUTH-001 | RB | BR-SYS-STATE-001 | src-tauri/src/session/mod.rs | 40 | - |

#### CLOUD-GATE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-ENT-DATA-002-RB-ENT-CLOUD-GATE-005 | RB | BR-ENT-DATA-002 | src/components/settings/BillingSettingsView.tsx | 153 | - |
| BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-006 | QUERY | BR-ENT-DATA-002 | src/services/entService.ts | 23 | - |
| BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-004 | QUERY | BR-ENT-DATA-002 | src-tauri/src/ent/commands.rs | 50 | - |
| BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-002 | GUARD | BR-ENT-VERIFY-001 | src-tauri/src/ent/gateway/gate.rs | 194 | - |
| BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-003 | GUARD | BR-ENT-VERIFY-001 | src-tauri/src/ent/gateway/gate.rs | 410 | - |
| BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111 | GUARD | BR-AG-OBS-002 term_ref: TERM-AG-001, TERM-CLOUD-003 | src-tauri/src/ent/telemetry.rs | 317 | AG-TURN |
| BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112, BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112 | EFFECT | BR-AG-OBS-002, BR-AG-OBS-003 term_ref: TERM-AG-001, TERM-CLOUD-003 | src-tauri/src/ent/telemetry.rs | 379 | AG-TURN |
| BR-ENT-DATA-002-GUARD-ENT-CLOUD-GATE-001 | GUARD | BR-ENT-DATA-002 | src-tauri/src/ent/usage.rs | 34 | - |
| BR-SYS-VERIFY-001-GUARD-SYS-CLOUD-GATE-001, BR-SYS-DATA-001-GUARD-SYS-CLOUD-GATE-001 | GUARD | BR-SYS-VERIFY-001, BR-SYS-DATA-001 | src-tauri/src/session/mod.rs | 76 | CLOUD-INVOKE |

#### CLOUD-INVOKE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| UTIL-ENT-CLOUD-INVOKE-001 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 31 | - |
| UTIL-ENT-CLOUD-INVOKE-002 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 59 | - |
| UTIL-ENT-CLOUD-INVOKE-003 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 80 | - |
| UTIL-ENT-CLOUD-INVOKE-004 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 107 | - |
| UTIL-ENT-CLOUD-INVOKE-005 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 122 | - |
| UTIL-ENT-CLOUD-INVOKE-006 | UTIL | [] | src/components/settings/BillingSettingsView.tsx | 134 | - |
| BR-ENT-DATA-003-QUERY-ENT-CLOUD-INVOKE-007 | QUERY | BR-ENT-DATA-003 | src/services/entService.ts | 36 | - |
| BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-116 | EFFECT | BR-ENT-DATA-003 | src/services/entService.ts | 49 | - |
| BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-117 | EFFECT | BR-ENT-DATA-003 | src/services/entService.ts | 82 | - |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-113 | EFFECT | BR-ENT-DATA-001 | src-tauri/src/ent/byok.rs | 95 | - |
| BR-ENT-DATA-001-QUERY-ENT-CLOUD-INVOKE-005 | QUERY | BR-ENT-DATA-001 | src-tauri/src/ent/byok.rs | 156 | - |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-114 | EFFECT | BR-ENT-DATA-001 | src-tauri/src/ent/byok.rs | 204 | - |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-115 | EFFECT | BR-ENT-DATA-001 | src-tauri/src/ent/byok.rs | 243 | - |
| BR-SYS-OBS-001-RB-ENT-CLOUD-INVOKE-003 | RB | BR-SYS-OBS-001 | src-tauri/src/ent/gateway/gate.rs | 55 | - |
| BR-SYS-OBS-001-DATA-ENT-CLOUD-INVOKE-001 | DATA | BR-SYS-OBS-001 | src-tauri/src/ent/gateway/gate.rs | 132 | - |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-001 | RB | BR-ENT-STATE-001 | src-tauri/src/ent/gateway/gate.rs | 164 | - |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-004 | RB | BR-ENT-STATE-001 | src-tauri/src/ent/gateway/stream.rs | 253 | - |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-002 | RB | BR-ENT-STATE-001 | src-tauri/src/ent/gateway/stream.rs | 492 | - |

#### DATA-MIGRATE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-005 | EFFECT | BR-WS-PERSIST-002 | src/services/workspaceService.ts | 196 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-006 | EFFECT | BR-WS-PERSIST-002 | src/services/workspaceService.ts | 299 | - |
| BR-WS-PERSIST-002-RB-SYS-DATA-MIGRATE-001 | RB | BR-WS-PERSIST-002 | src/shell/App.tsx | 32 | - |
| BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-001 | RB | BR-WS-PERSIST-002 | src/shell/Welcome.tsx | 21 | - |
| BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-002 | RB | BR-WS-PERSIST-002 | src/shell/Workbench.tsx | 52 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-004 | EFFECT | BR-WS-PERSIST-002 | src/store/workspaceShell.ts | 46 | - |
| BR-SYS-PERSIST-001-EFFECT-SYS-DATA-MIGRATE-001 | EFFECT | BR-SYS-PERSIST-001 | src-tauri/src/db/mod.rs | 683 | - |
| BR-SYS-STATE-005-EFFECT-SYS-DATA-MIGRATE-002 | EFFECT | BR-SYS-STATE-005 | src-tauri/src/de/lifecycle.rs | 224 | - |
| BR-SYS-STATE-005-EFFECT-SYS-DATA-MIGRATE-003 | EFFECT | BR-SYS-STATE-005 | src-tauri/src/de/lifecycle.rs | 262 | - |
| BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001 | DATA | BR-SYS-DATA-002, BR-SYS-DATA-008 term_ref: TERM-AG-020, TERM-AG-021, TERM-AG-023 | src-tauri/src/types/mod.rs | 9 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-001 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 34 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-002 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 77 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-003 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 105 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-007 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 127 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-008 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 156 | - |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-009 | EFFECT | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 213 | - |
| BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-001 | QUERY | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 239 | - |
| BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-002 | QUERY | BR-WS-PERSIST-002 | src-tauri/src/workspace/lifecycle.rs | 263 | - |

#### DE-DIFF

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-DE-DATA-001-RB-DE-DE-DIFF-010 | RB | BR-DE-DATA-001 | src/components/de/DiffAllActionsBar.tsx | 20 | - |
| UTIL-DE-DE-DIFF-019 | UTIL | [] | src/components/de/DiffCard.tsx | 185 | - |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | BR-DE-DATA-001, BR-DE-DATA-002, BR-DE-STATE-001 term_ref: TERM-DE-003, TERM-DE-005, TERM-ED-008 | src/components/de/DiffCard.tsx | 459 | - |
| BR-DE-DATA-001-RB-DE-DE-DIFF-011 | RB | BR-DE-DATA-001 | src/components/de/DiffList.tsx | 11 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001 | EFFECT | BR-CORE-STATE-001, BR-CORE-STATE-003, BR-DE-DATA-001, BR-DE-STATE-001 | src/components/ed/Editor.tsx | 3677 | ED-EDIT, ED-DECOR |
| BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024 | API | BR-DE-DATA-001, BR-AG-DATA-008 term_ref: TERM-DE-001, TERM-DE-003, TERM-AG-020 | src/diffCore/awareness.ts | 8 | AG-TURN |
| UTIL-DE-DE-DIFF-003 | UTIL | [] | src/diffCore/awareness.ts | 81 | - |
| UTIL-DE-DE-DIFF-004 | UTIL | [] | src/diffCore/awareness.ts | 108 | - |
| UTIL-DE-DE-DIFF-005 | UTIL | [] | src/diffCore/awareness.ts | 138 | - |
| UTIL-DE-DE-DIFF-006 | UTIL | [] | src/diffCore/awareness.ts | 172 | - |
| UTIL-DE-DE-DIFF-007 | UTIL | [] | src/diffCore/awareness.ts | 211 | - |
| UTIL-DE-DE-DIFF-008 | UTIL | [] | src/diffCore/awareness.ts | 249 | - |
| UTIL-DE-DE-DIFF-009 | UTIL | [] | src/diffCore/awareness.ts | 306 | - |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | BR-DE-DATA-001, BR-DE-DATA-003, BR-DE-STATE-001, BR-SYS-STATE-008 term_ref: TERM-DE-001, TERM-DE-003 | src/diffCore/coordinator.ts | 6 | ED-EDIT |
| UTIL-DE-DE-DIFF-001 | UTIL | [] | src/diffCore/coordinator.ts | 34 | - |
| UTIL-DE-DE-DIFF-002 | UTIL | [] | src/diffCore/coordinator.ts | 53 | - |
| BR-DE-DATA-003-QUERY-DE-DE-DIFF-004 | QUERY | BR-DE-DATA-003 | src/diffCore/coordinator.ts | 118 | - |
| BR-DE-DATA-001-QUERY-DE-DE-DIFF-008 | QUERY | BR-DE-DATA-001 | src/diffCore/coordinator.ts | 189 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-318 | EFFECT | BR-DE-DATA-001 | src/diffCore/coordinator.ts | 237 | - |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-009 | QUERY | BR-DE-DATA-005 | src/diffCore/coordinator.ts | 261 | - |
| BR-DE-DATA-001-API-DE-DE-DIFF-021, BR-DE-STATE-001-API-DE-DE-DIFF-021 | API | BR-DE-DATA-001, BR-DE-STATE-001 term_ref: TERM-DE-001, TERM-DE-003 | src/diffCore/hostRegistry.ts | 7 | - |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-306 | EFFECT | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 21 | - |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-307 | EFFECT | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 39 | - |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-005 | QUERY | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 54 | - |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-309 | EFFECT | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 67 | - |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-310 | EFFECT | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 90 | - |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-006 | QUERY | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 114 | - |
| BR-DE-DATA-005-API-DE-DE-DIFF-306 | API | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 139 | - |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-311 | EFFECT | BR-DE-DATA-005 | src/diffCore/hostRegistry.ts | 200 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-022, BR-DE-STATE-001-EFFECT-DE-DE-DIFF-022 | EFFECT | BR-DE-DATA-001, BR-DE-STATE-001 term_ref: TERM-DE-001, TERM-DE-003 | src/diffCore/navigator.ts | 14 | ED-EDIT |
| UTIL-DE-DE-DIFF-020 | UTIL | [] | src/diffCore/navigator.ts | 50 | - |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-319 | EFFECT | BR-DE-DATA-004 | src/diffCore/navigator.ts | 91 | - |
| BR-DE-DATA-004-API-DE-DE-DIFF-307 | API | BR-DE-DATA-004 | src/diffCore/navigator.ts | 124 | - |
| BR-DE-DATA-001-DATA-DE-DE-DIFF-020, BR-DE-STATE-001-DATA-DE-DE-DIFF-020 | DATA | BR-DE-DATA-001, BR-DE-STATE-001 term_ref: TERM-DE-001, TERM-DE-003 | src/diffCore/types.ts | 5 | - |
| UTIL-DE-DE-DIFF-015 | UTIL | [] | src/diffCore/types.ts | 113 | - |
| UTIL-DE-DE-DIFF-016 | UTIL | [] | src/diffCore/types.ts | 172 | - |
| UTIL-DE-DE-DIFF-017 | UTIL | [] | src/diffCore/types.ts | 222 | - |
| BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025 | API | BR-DE-DATA-002, BR-AG-DATA-008 term_ref: TERM-DE-003, TERM-DE-004, TERM-AG-020 | src/diffCore/udeSummary.ts | 4 | AG-TURN |
| UTIL-DE-DE-DIFF-018 | UTIL | [] | src/diffCore/udeSummary.ts | 385 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-312 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 202 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-313 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 252 | - |
| BR-SYS-STATE-008-EFFECT-DE-DE-DIFF-008 | EFFECT | BR-SYS-STATE-008 | src/services/deService.ts | 354 | ED-EDIT |
| BR-SYS-STATE-008-API-DE-DE-DIFF-305 | API | BR-SYS-STATE-008 | src/services/deService.ts | 385 | - |
| BR-DE-DATA-003-EFFECT-DE-DE-DIFF-308 | EFFECT | BR-DE-DATA-003 | src/services/deService.ts | 405 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-314 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 504 | - |
| BR-DE-DATA-001-QUERY-DE-DE-DIFF-007 | QUERY | BR-DE-DATA-001 | src/services/deService.ts | 578 | - |
| BR-DE-DATA-002-EFFECT-DE-DE-DIFF-009 | EFFECT | BR-DE-DATA-002 term_ref: TERM-DE-004, TERM-ED-008 | src/services/deService.ts | 615 | - |
| BR-DE-DATA-002-EFFECT-DE-DE-DIFF-304 | EFFECT | BR-DE-DATA-002 | src/services/deService.ts | 638 | - |
| BR-CORE-STATE-001-EFFECT-DE-ED-EDIT-010 | EFFECT | BR-CORE-STATE-001 | src/services/deService.ts | 702 | ED-EDIT |
| BR-CORE-STATE-003-EFFECT-DE-ED-EDIT-011 | EFFECT | BR-CORE-STATE-003 | src/services/deService.ts | 805 | ED-EDIT, ED-DECOR, WS-SAVE |
| BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-305 | EFFECT | BR-CORE-STATE-003 | src/services/deService.ts | 831 | - |
| BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001 | API | BR-CORE-STATE-001, BR-CORE-STATE-002, BR-CORE-STATE-003 | src/services/deService.ts | 878 | ED-EDIT, WS-SAVE, WS-DIFF-APPLY |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-315 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 1047 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-316 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 1527 | - |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-317 | EFFECT | BR-DE-DATA-001 | src/services/deService.ts | 1577 | - |
| BR-DE-DATA-002-RB-ED-DE-DIFF-028 | RB | BR-DE-DATA-002 term_ref: TERM-DE-004, TERM-ED-008 | src/services/edImageOps.ts | 547 | - |
| BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001 | EFFECT | BR-CORE-STATE-001, BR-CORE-STATE-003 | src/services/edService.ts | 173 | ED-EDIT, WS-SAVE |
| BR-DE-DATA-004-API-DE-DE-DIFF-301 | API | BR-DE-DATA-004 | src/services/xlsxService.ts | 823 | - |
| BR-DE-DATA-004-API-DE-DE-DIFF-302 | API | BR-DE-DATA-004 | src/services/xlsxService.ts | 837 | - |
| BR-DE-DATA-004-API-DE-DE-DIFF-304 | API | BR-DE-DATA-004 | src/services/xlsxService.ts | 853 | - |
| UTIL-DE-DE-DIFF-010 | UTIL | [] | src/store/deStore.ts | 62 | - |
| UTIL-DE-DE-DIFF-011 | UTIL | [] | src/store/deStore.ts | 97 | - |
| UTIL-DE-DE-DIFF-012 | UTIL | [] | src/store/deStore.ts | 153 | - |
| UTIL-DE-DE-DIFF-013 | UTIL | [] | src/store/deStore.ts | 182 | - |
| BR-DE-DATA-001-RB-DE-DE-DIFF-007, BR-DE-STATE-001-RB-DE-DE-DIFF-007 | RB | BR-DE-DATA-001, BR-DE-STATE-001 term_ref: TERM-DE-001, TERM-DE-005 | src/store/deStore.ts | 322 | ED-EDIT |
| UTIL-DE-DE-DIFF-014 | UTIL | [] | src/store/deStore.ts | 404 | - |
| BR-DE-STATE-001-RB-DE-DE-DIFF-002 | RB | BR-DE-STATE-001 term_ref: TERM-DE-001, TERM-DE-003 | src/store/deStore.ts | 428 | - |
| BR-DE-DATA-001-RB-DE-DE-DIFF-008 | RB | BR-DE-DATA-001 | src/store/deStore.ts | 621 | - |
| BR-DE-DATA-001-RB-DE-DE-DIFF-009 | RB | BR-DE-DATA-001 | src/store/deStore.ts | 634 | - |
| BR-DE-DATA-001-RB-DE-DE-DIFF-006 | RB | BR-DE-DATA-001 term_ref: TERM-DE-005 | src-tauri/src/ag/block_ops.rs | 918 | - |
| BR-DE-STATE-002-GUARD-DE-DE-DIFF-001 | GUARD | BR-DE-STATE-002 | src-tauri/src/de/expiry.rs | 34 | - |
| BR-DE-DATA-003-GUARD-DE-DE-DIFF-003 | GUARD | BR-DE-DATA-003 | src-tauri/src/de/expiry.rs | 62 | - |
| BR-DE-DATA-002-DATA-DE-DE-DIFF-001 | DATA | BR-DE-DATA-002 | src-tauri/src/de/generate.rs | 41 | - |
| BR-AG-DATA-003-GUARD-DE-DE-DIFF-004 | GUARD | BR-AG-DATA-003 term_ref: TERM-AG-019 | src-tauri/src/de/generate.rs | 61 | - |
| BR-DE-DATA-001-GUARD-DE-DE-DIFF-005 | GUARD | BR-DE-DATA-001 | src-tauri/src/de/generate.rs | 87 | - |
| BR-DE-STATE-002-QUERY-DE-DE-DIFF-001 | QUERY | BR-DE-STATE-002 | src-tauri/src/de/lifecycle.rs | 56 | - |
| BR-DE-STATE-002-GUARD-DE-DE-DIFF-002 | GUARD | BR-DE-STATE-002 | src-tauri/src/de/lifecycle.rs | 83 | - |
| BR-DE-DATA-003-GUARD-DE-DE-DIFF-006 | GUARD | BR-DE-DATA-003 | src-tauri/src/de/lifecycle.rs | 111 | - |
| BR-DE-STATE-002-EFFECT-DE-DE-DIFF-001 | EFFECT | BR-DE-STATE-002 | src-tauri/src/de/lifecycle.rs | 133 | - |
| BR-SYS-DATA-005-EFFECT-DE-DE-DIFF-003 | EFFECT | BR-SYS-DATA-005 | src-tauri/src/de/lifecycle.rs | 157 | - |
| BR-SYS-DATA-005-EFFECT-DE-DE-DIFF-004 | EFFECT | BR-SYS-DATA-005 | src-tauri/src/de/lifecycle.rs | 180 | - |
| BR-DE-STATE-001-RB-DE-DE-DIFF-001 | RB | BR-DE-STATE-001 | src-tauri/src/de/mod.rs | 123 | - |
| BR-DE-DATA-001-API-DE-DE-DIFF-030, BR-DE-STATE-001-API-DE-DE-DIFF-030 | API | BR-DE-DATA-001, BR-DE-STATE-001 term_ref: TERM-DE-001 | src-tauri/src/de/routes.rs | 193 | - |
| BR-CORE-STATE-001-EFFECT-DE-DE-DIFF-005 | EFFECT | BR-CORE-STATE-001 | src-tauri/src/de/routes.rs | 650 | ED-EDIT, WS-SAVE |
| BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-006 | EFFECT | BR-CORE-STATE-003 | src-tauri/src/de/routes.rs | 815 | ED-EDIT, ED-DECOR, WS-SAVE |
| BR-CORE-STATE-002-EFFECT-DE-DE-DIFF-007 | EFFECT | BR-CORE-STATE-002 | src-tauri/src/de/routes.rs | 940 | WS-DIFF-APPLY |
| BR-DE-DATA-002-IO-DE-DE-DIFF-002 | IO | BR-DE-DATA-002 term_ref: TERM-DE-004 | src-tauri/src/de/store.rs | 34 | - |
| BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006 | IO | BR-DE-DATA-001, BR-DE-DATA-002 term_ref: TERM-DE-001, TERM-DE-004, TERM-DE-005 | src-tauri/src/de/store.rs | 74 | - |
| BR-DE-DATA-002-QUERY-DE-DE-DIFF-002 | QUERY | BR-DE-DATA-002 term_ref: TERM-DE-004 | src-tauri/src/de/store.rs | 109 | - |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-301 | EFFECT | BR-DE-DATA-004 | src-tauri/src/de/xlsx_diff.rs | 440 | - |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-302 | EFFECT | BR-DE-DATA-004 | src-tauri/src/de/xlsx_diff.rs | 725 | - |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-303 | EFFECT | BR-DE-DATA-004 | src-tauri/src/de/xlsx_diff.rs | 909 | - |
| BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031 | GUARD | BR-DE-DATA-001 | src-tauri/src/doc/pptx_session/mod.rs | 208 | - |
| BR-DE-DATA-002-EFFECT-WS-DE-DIFF-004 | EFFECT | BR-DE-DATA-002 term_ref: TERM-DE-004, TERM-ED-008 | src-tauri/src/workspace/diff_apply.rs | 232 | - |

#### DOC-CONVERT

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-001-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-004-DATA-DOC-DOC-CONVERT-080 | DATA | BR-DOC-DATA-002, BR-ED-DATA-001, BR-ED-DATA-004 | src/docxEngine/blockAnchors.ts | 2 | ED-EDIT |
| UTIL-DOC-DOC-CONVERT-416 | UTIL | [] | src/docxEngine/chart.ts | 36 | - |
| UTIL-DOC-DOC-CONVERT-415 | UTIL | [] | src/docxEngine/chart.ts | 265 | - |
| UTIL-DOC-DOC-CONVERT-414 | UTIL | [] | src/docxEngine/chart.ts | 279 | - |
| UTIL-DOC-DOC-CONVERT-413 | UTIL | [] | src/docxEngine/chart.ts | 294 | - |
| UTIL-DOC-DOC-CONVERT-412 | UTIL | [] | src/docxEngine/chart.ts | 596 | - |
| UTIL-DOC-DOC-CONVERT-411 | UTIL | [] | src/docxEngine/chart.ts | 678 | - |
| UTIL-DOC-DOC-CONVERT-410 | UTIL | [] | src/docxEngine/chart.ts | 859 | - |
| UTIL-DOC-DOC-CONVERT-409 | UTIL | [] | src/docxEngine/chart.ts | 976 | - |
| UTIL-DOC-DOC-CONVERT-508 | UTIL | [] | src/docxEngine/commentsPatch.ts | 35 | - |
| UTIL-DOC-DOC-CONVERT-507 | UTIL | [] | src/docxEngine/commentsPatch.ts | 96 | - |
| UTIL-DOC-DOC-CONVERT-510 | UTIL | [] | src/docxEngine/docxToPmJson.ts | 92 | - |
| UTIL-DOC-DOC-CONVERT-509 | UTIL | [] | src/docxEngine/docxToPmJson.ts | 153 | - |
| UTIL-DOC-DOC-CONVERT-480 | UTIL | [] | src/docxEngine/font-table.ts | 10 | - |
| UTIL-DOC-DOC-CONVERT-479 | UTIL | [] | src/docxEngine/font-table.ts | 71 | - |
| UTIL-DOC-DOC-CONVERT-478 | UTIL | [] | src/docxEngine/font-table.ts | 90 | - |
| UTIL-DOC-DOC-CONVERT-477 | UTIL | [] | src/docxEngine/font-table.ts | 112 | - |
| UTIL-DOC-DOC-CONVERT-506 | UTIL | [] | src/docxEngine/headerFooterPatch.ts | 86 | - |
| UTIL-DOC-DOC-CONVERT-505 | UTIL | [] | src/docxEngine/headerFooterPatch.ts | 201 | - |
| UTIL-DOC-DOC-CONVERT-504 | UTIL | [] | src/docxEngine/headerFooterPatch.ts | 243 | - |
| UTIL-DOC-DOC-CONVERT-499 | UTIL | [] | src/docxEngine/ink.ts | 49 | - |
| UTIL-DOC-DOC-CONVERT-498 | UTIL | [] | src/docxEngine/ink.ts | 96 | - |
| UTIL-DOC-DOC-CONVERT-497 | UTIL | [] | src/docxEngine/ink.ts | 123 | - |
| UTIL-DOC-DOC-CONVERT-496 | UTIL | [] | src/docxEngine/ink.ts | 156 | - |
| UTIL-DOC-DOC-CONVERT-430 | UTIL | [] | src/docxEngine/list-markers.ts | 84 | - |
| UTIL-DOC-DOC-CONVERT-429 | UTIL | [] | src/docxEngine/list-markers.ts | 98 | - |
| UTIL-DOC-DOC-CONVERT-428 | UTIL | [] | src/docxEngine/list-markers.ts | 157 | - |
| UTIL-DOC-DOC-CONVERT-427 | UTIL | [] | src/docxEngine/list-markers.ts | 182 | - |
| UTIL-DOC-DOC-CONVERT-426 | UTIL | [] | src/docxEngine/list-markers.ts | 248 | - |
| UTIL-DOC-DOC-CONVERT-425 | UTIL | [] | src/docxEngine/list-markers.ts | 270 | - |
| UTIL-DOC-DOC-CONVERT-436 | UTIL | [] | src/docxEngine/math.ts | 26 | - |
| UTIL-DOC-DOC-CONVERT-435 | UTIL | [] | src/docxEngine/math.ts | 41 | - |
| UTIL-DOC-DOC-CONVERT-434 | UTIL | [] | src/docxEngine/math.ts | 72 | - |
| UTIL-DOC-DOC-CONVERT-433 | UTIL | [] | src/docxEngine/math.ts | 527 | - |
| UTIL-DOC-DOC-CONVERT-432 | UTIL | [] | src/docxEngine/math.ts | 757 | - |
| UTIL-DOC-DOC-CONVERT-431 | UTIL | [] | src/docxEngine/math.ts | 775 | - |
| UTIL-DOC-DOC-CONVERT-512 | UTIL | [] | src/docxEngine/metafile.ts | 21 | - |
| UTIL-DOC-DOC-CONVERT-511 | UTIL | [] | src/docxEngine/metafile.ts | 70 | - |
| UTIL-DOC-DOC-CONVERT-514 | UTIL | [] | src/docxEngine/notes.ts | 40 | - |
| UTIL-DOC-DOC-CONVERT-513 | UTIL | [] | src/docxEngine/notes.ts | 189 | - |
| UTIL-DOC-DOC-CONVERT-503 | UTIL | [] | src/docxEngine/notesPatch.ts | 57 | - |
| UTIL-DOC-DOC-CONVERT-502 | UTIL | [] | src/docxEngine/notesPatch.ts | 131 | - |
| UTIL-DOC-DOC-CONVERT-501 | UTIL | [] | src/docxEngine/notesPatch.ts | 148 | - |
| UTIL-DOC-DOC-CONVERT-500 | UTIL | [] | src/docxEngine/notesPatch.ts | 172 | - |
| UTIL-DOC-DOC-CONVERT-516 | UTIL | [] | src/docxEngine/ooxml-normalize.ts | 179 | - |
| UTIL-DOC-DOC-CONVERT-515 | UTIL | [] | src/docxEngine/ooxml-normalize.ts | 218 | - |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-338 | EFFECT | BR-DOC-DATA-002 | src/docxEngine/parse-block-passes.ts | 22 | - |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-337 | EFFECT | BR-DOC-DATA-002 | src/docxEngine/parse-block-passes.ts | 103 | - |
| UTIL-DOC-DOC-CONVERT-528 | UTIL | [] | src/docxEngine/parse-block-passes.ts | 129 | - |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-336 | EFFECT | BR-DOC-DATA-002 | src/docxEngine/parse-block-passes.ts | 161 | - |
| UTIL-DOC-DOC-CONVERT-527 | UTIL | [] | src/docxEngine/parse-block-passes.ts | 204 | - |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-335 | EFFECT | BR-DOC-DATA-002 | src/docxEngine/parse-block-passes.ts | 237 | - |
| UTIL-DOC-DOC-CONVERT-424 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 31 | - |
| UTIL-DOC-DOC-CONVERT-423 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 184 | - |
| UTIL-DOC-DOC-CONVERT-422 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 257 | - |
| UTIL-DOC-DOC-CONVERT-421 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 293 | - |
| UTIL-DOC-DOC-CONVERT-420 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 381 | - |
| UTIL-DOC-DOC-CONVERT-419 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 446 | - |
| UTIL-DOC-DOC-CONVERT-418 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 550 | - |
| UTIL-DOC-DOC-CONVERT-417 | UTIL | [] | src/docxEngine/parse-drawing-geometry.ts | 602 | - |
| UTIL-DOC-DOC-CONVERT-491 | UTIL | [] | src/docxEngine/parse-fields.ts | 15 | - |
| UTIL-DOC-DOC-CONVERT-490 | UTIL | [] | src/docxEngine/parse-fields.ts | 49 | - |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-339 | EFFECT | BR-DOC-DATA-002 | src/docxEngine/parse-fields.ts | 232 | - |
| UTIL-DOC-DOC-CONVERT-489 | UTIL | [] | src/docxEngine/parse-fields.ts | 283 | - |
| UTIL-DOC-DOC-CONVERT-456 | UTIL | [] | src/docxEngine/parse-package.ts | 30 | - |
| UTIL-DOC-DOC-CONVERT-455 | UTIL | [] | src/docxEngine/parse-package.ts | 49 | - |
| UTIL-DOC-DOC-CONVERT-454 | UTIL | [] | src/docxEngine/parse-package.ts | 94 | - |
| UTIL-DOC-DOC-CONVERT-453 | UTIL | [] | src/docxEngine/parse-package.ts | 145 | - |
| UTIL-DOC-DOC-CONVERT-452 | UTIL | [] | src/docxEngine/parse-package.ts | 177 | - |
| UTIL-DOC-DOC-CONVERT-451 | UTIL | [] | src/docxEngine/parse-package.ts | 206 | - |
| UTIL-DOC-DOC-CONVERT-450 | UTIL | [] | src/docxEngine/parse-package.ts | 295 | - |
| UTIL-DOC-DOC-CONVERT-349 | UTIL | [] | src/docxEngine/parse-props.ts | 41 | - |
| UTIL-DOC-DOC-CONVERT-350 | UTIL | [] | src/docxEngine/parse-props.ts | 61 | - |
| UTIL-DOC-DOC-CONVERT-351 | UTIL | [] | src/docxEngine/parse-props.ts | 85 | - |
| UTIL-DOC-DOC-CONVERT-352 | UTIL | [] | src/docxEngine/parse-props.ts | 109 | - |
| UTIL-DOC-DOC-CONVERT-353 | UTIL | [] | src/docxEngine/parse-props.ts | 141 | - |
| UTIL-DOC-DOC-CONVERT-354 | UTIL | [] | src/docxEngine/parse-props.ts | 181 | - |
| UTIL-DOC-DOC-CONVERT-355 | UTIL | [] | src/docxEngine/parse-props.ts | 199 | - |
| UTIL-DOC-DOC-CONVERT-356 | UTIL | [] | src/docxEngine/parse-props.ts | 228 | - |
| UTIL-DOC-DOC-CONVERT-357 | UTIL | [] | src/docxEngine/parse-props.ts | 266 | - |
| UTIL-DOC-DOC-CONVERT-358 | UTIL | [] | src/docxEngine/parse-props.ts | 289 | - |
| UTIL-DOC-DOC-CONVERT-359 | UTIL | [] | src/docxEngine/parse-props.ts | 304 | - |
| UTIL-DOC-DOC-CONVERT-360 | UTIL | [] | src/docxEngine/parse-props.ts | 321 | - |
| UTIL-DOC-DOC-CONVERT-361 | UTIL | [] | src/docxEngine/parse-props.ts | 336 | - |
| UTIL-DOC-DOC-CONVERT-362 | UTIL | [] | src/docxEngine/parse-props.ts | 353 | - |
| UTIL-DOC-DOC-CONVERT-363 | UTIL | [] | src/docxEngine/parse-props.ts | 382 | - |
| UTIL-DOC-DOC-CONVERT-364 | UTIL | [] | src/docxEngine/parse-props.ts | 399 | - |
| UTIL-DOC-DOC-CONVERT-365 | UTIL | [] | src/docxEngine/parse-props.ts | 434 | - |
| UTIL-DOC-DOC-CONVERT-366 | UTIL | [] | src/docxEngine/parse-props.ts | 487 | - |
| UTIL-DOC-DOC-CONVERT-367 | UTIL | [] | src/docxEngine/parse-props.ts | 535 | - |
| UTIL-DOC-DOC-CONVERT-368 | UTIL | [] | src/docxEngine/parse-props.ts | 552 | - |
| UTIL-DOC-DOC-CONVERT-369 | UTIL | [] | src/docxEngine/parse-props.ts | 631 | - |
| UTIL-DOC-DOC-CONVERT-370 | UTIL | [] | src/docxEngine/parse-props.ts | 655 | - |
| UTIL-DOC-DOC-CONVERT-371 | UTIL | [] | src/docxEngine/parse-props.ts | 684 | - |
| UTIL-DOC-DOC-CONVERT-372 | UTIL | [] | src/docxEngine/parse-props.ts | 720 | - |
| UTIL-DOC-DOC-CONVERT-373 | UTIL | [] | src/docxEngine/parse-props.ts | 747 | - |
| UTIL-DOC-DOC-CONVERT-374 | UTIL | [] | src/docxEngine/parse-props.ts | 792 | - |
| UTIL-DOC-DOC-CONVERT-375 | UTIL | [] | src/docxEngine/parse-props.ts | 835 | - |
| UTIL-DOC-DOC-CONVERT-376 | UTIL | [] | src/docxEngine/parse-props.ts | 862 | - |
| UTIL-DOC-DOC-CONVERT-377 | UTIL | [] | src/docxEngine/parse-props.ts | 901 | - |
| UTIL-DOC-DOC-CONVERT-378 | UTIL | [] | src/docxEngine/parse-props.ts | 927 | - |
| UTIL-DOC-DOC-CONVERT-379 | UTIL | [] | src/docxEngine/parse-props.ts | 940 | - |
| UTIL-DOC-DOC-CONVERT-380 | UTIL | [] | src/docxEngine/parse-props.ts | 1034 | - |
| UTIL-DOC-DOC-CONVERT-381 | UTIL | [] | src/docxEngine/parse-props.ts | 1061 | - |
| UTIL-DOC-DOC-CONVERT-382 | UTIL | [] | src/docxEngine/parse-props.ts | 1132 | - |
| UTIL-DOC-DOC-CONVERT-383 | UTIL | [] | src/docxEngine/parse-props.ts | 1145 | - |
| UTIL-DOC-DOC-CONVERT-384 | UTIL | [] | src/docxEngine/parse-props.ts | 1216 | - |
| UTIL-DOC-DOC-CONVERT-385 | UTIL | [] | src/docxEngine/parse-props.ts | 1247 | - |
| UTIL-DOC-DOC-CONVERT-386 | UTIL | [] | src/docxEngine/parse-props.ts | 1310 | - |
| UTIL-DOC-DOC-CONVERT-387 | UTIL | [] | src/docxEngine/parse-props.ts | 1355 | - |
| UTIL-DOC-DOC-CONVERT-388 | UTIL | [] | src/docxEngine/parse-props.ts | 1391 | - |
| UTIL-DOC-DOC-CONVERT-389 | UTIL | [] | src/docxEngine/parse-props.ts | 1414 | - |
| UTIL-DOC-DOC-CONVERT-390 | UTIL | [] | src/docxEngine/parse-props.ts | 1428 | - |
| UTIL-DOC-DOC-CONVERT-391 | UTIL | [] | src/docxEngine/parse-props.ts | 1442 | - |
| UTIL-DOC-DOC-CONVERT-392 | UTIL | [] | src/docxEngine/parse-props.ts | 1464 | - |
| UTIL-DOC-DOC-CONVERT-488 | UTIL | [] | src/docxEngine/parse-sdt.ts | 11 | - |
| UTIL-DOC-DOC-CONVERT-487 | UTIL | [] | src/docxEngine/parse-sdt.ts | 69 | - |
| UTIL-DOC-DOC-CONVERT-486 | UTIL | [] | src/docxEngine/parse-sdt.ts | 104 | - |
| UTIL-DOC-DOC-CONVERT-485 | UTIL | [] | src/docxEngine/parse-sdt.ts | 160 | - |
| UTIL-DOC-DOC-CONVERT-518 | UTIL | [] | src/docxEngine/parse-styles.ts | 48 | - |
| UTIL-DOC-DOC-CONVERT-517 | UTIL | [] | src/docxEngine/parse-styles.ts | 419 | - |
| UTIL-DOC-DOC-CONVERT-442 | UTIL | [] | src/docxEngine/parse-vml.ts | 51 | - |
| UTIL-DOC-DOC-CONVERT-441 | UTIL | [] | src/docxEngine/parse-vml.ts | 96 | - |
| UTIL-DOC-DOC-CONVERT-440 | UTIL | [] | src/docxEngine/parse-vml.ts | 121 | - |
| UTIL-DOC-DOC-CONVERT-439 | UTIL | [] | src/docxEngine/parse-vml.ts | 161 | - |
| UTIL-DOC-DOC-CONVERT-438 | UTIL | [] | src/docxEngine/parse-vml.ts | 228 | - |
| UTIL-DOC-DOC-CONVERT-437 | UTIL | [] | src/docxEngine/parse-vml.ts | 254 | - |
| UTIL-DOC-DOC-CONVERT-401 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 15 | - |
| UTIL-DOC-DOC-CONVERT-400 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 28 | - |
| UTIL-DOC-DOC-CONVERT-399 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 41 | - |
| UTIL-DOC-DOC-CONVERT-398 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 70 | - |
| UTIL-DOC-DOC-CONVERT-397 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 84 | - |
| UTIL-DOC-DOC-CONVERT-396 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 100 | - |
| UTIL-DOC-DOC-CONVERT-395 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 129 | - |
| UTIL-DOC-DOC-CONVERT-394 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 152 | - |
| UTIL-DOC-DOC-CONVERT-393 | UTIL | [] | src/docxEngine/parse-xml-text.ts | 176 | - |
| UTIL-DOC-DOC-CONVERT-525 | UTIL | [] | src/docxEngine/pmToDocxPatch.ts | 312 | - |
| UTIL-DOC-DOC-CONVERT-526 | UTIL | [] | src/docxEngine/scan.ts | 31 | - |
| UTIL-DOC-DOC-CONVERT-464 | UTIL | [] | src/docxEngine/section.ts | 84 | - |
| UTIL-DOC-DOC-CONVERT-463 | UTIL | [] | src/docxEngine/section.ts | 148 | - |
| UTIL-DOC-DOC-CONVERT-462 | UTIL | [] | src/docxEngine/section.ts | 165 | - |
| UTIL-DOC-DOC-CONVERT-461 | UTIL | [] | src/docxEngine/section.ts | 223 | - |
| UTIL-DOC-DOC-CONVERT-460 | UTIL | [] | src/docxEngine/section.ts | 250 | - |
| UTIL-DOC-DOC-CONVERT-459 | UTIL | [] | src/docxEngine/section.ts | 277 | - |
| UTIL-DOC-DOC-CONVERT-458 | UTIL | [] | src/docxEngine/section.ts | 408 | - |
| UTIL-DOC-DOC-CONVERT-457 | UTIL | [] | src/docxEngine/section.ts | 429 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-085, BR-ED-DATA-003-DATA-DOC-DOC-CONVERT-085 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/section.ts | 467 | ED-EDIT |
| UTIL-DOC-DOC-CONVERT-470 | UTIL | [] | src/docxEngine/sources.ts | 17 | - |
| UTIL-DOC-DOC-CONVERT-469 | UTIL | [] | src/docxEngine/sources.ts | 34 | - |
| UTIL-DOC-DOC-CONVERT-468 | UTIL | [] | src/docxEngine/sources.ts | 121 | - |
| UTIL-DOC-DOC-CONVERT-467 | UTIL | [] | src/docxEngine/sources.ts | 153 | - |
| UTIL-DOC-DOC-CONVERT-466 | UTIL | [] | src/docxEngine/sources.ts | 172 | - |
| UTIL-DOC-DOC-CONVERT-465 | UTIL | [] | src/docxEngine/sources.ts | 186 | - |
| UTIL-DOC-DOC-CONVERT-449 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 34 | - |
| UTIL-DOC-DOC-CONVERT-448 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 55 | - |
| UTIL-DOC-DOC-CONVERT-447 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 82 | - |
| UTIL-DOC-DOC-CONVERT-446 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 105 | - |
| UTIL-DOC-DOC-CONVERT-445 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 126 | - |
| UTIL-DOC-DOC-CONVERT-444 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 147 | - |
| UTIL-DOC-DOC-CONVERT-443 | UTIL | [] | src/docxEngine/styleCascadeResolver.ts | 194 | - |
| UTIL-DOC-DOC-CONVERT-520 | UTIL | [] | src/docxEngine/styleRegistry.ts | 258 | - |
| UTIL-DOC-DOC-CONVERT-519 | UTIL | [] | src/docxEngine/styleRegistry.ts | 328 | - |
| UTIL-DOC-DOC-CONVERT-484 | UTIL | [] | src/docxEngine/symbol-fonts.ts | 217 | - |
| UTIL-DOC-DOC-CONVERT-483 | UTIL | [] | src/docxEngine/symbol-fonts.ts | 230 | - |
| UTIL-DOC-DOC-CONVERT-482 | UTIL | [] | src/docxEngine/symbol-fonts.ts | 246 | - |
| UTIL-DOC-DOC-CONVERT-481 | UTIL | [] | src/docxEngine/symbol-fonts.ts | 264 | - |
| UTIL-DOC-DOC-CONVERT-476 | UTIL | [] | src/docxEngine/theme.ts | 19 | - |
| UTIL-DOC-DOC-CONVERT-475 | UTIL | [] | src/docxEngine/theme.ts | 82 | - |
| UTIL-DOC-DOC-CONVERT-474 | UTIL | [] | src/docxEngine/theme.ts | 110 | - |
| UTIL-DOC-DOC-CONVERT-473 | UTIL | [] | src/docxEngine/theme.ts | 177 | - |
| UTIL-DOC-DOC-CONVERT-472 | UTIL | [] | src/docxEngine/theme.ts | 207 | - |
| UTIL-DOC-DOC-CONVERT-471 | UTIL | [] | src/docxEngine/theme.ts | 240 | - |
| UTIL-DOC-DOC-CONVERT-522 | UTIL | [] | src/docxEngine/tiff.ts | 12 | - |
| UTIL-DOC-DOC-CONVERT-521 | UTIL | [] | src/docxEngine/tiff.ts | 42 | - |
| UTIL-DOC-DOC-CONVERT-495 | UTIL | [] | src/docxEngine/watermark.ts | 31 | - |
| UTIL-DOC-DOC-CONVERT-494 | UTIL | [] | src/docxEngine/watermark.ts | 53 | - |
| UTIL-DOC-DOC-CONVERT-493 | UTIL | [] | src/docxEngine/watermark.ts | 116 | - |
| UTIL-DOC-DOC-CONVERT-492 | UTIL | [] | src/docxEngine/watermark.ts | 165 | - |
| UTIL-DOC-DOC-CONVERT-335 | UTIL | [] | src/docxEngine/xml-utils.ts | 25 | - |
| UTIL-DOC-DOC-CONVERT-336 | UTIL | [] | src/docxEngine/xml-utils.ts | 37 | - |
| UTIL-DOC-DOC-CONVERT-337 | UTIL | [] | src/docxEngine/xml-utils.ts | 52 | - |
| UTIL-DOC-DOC-CONVERT-338 | UTIL | [] | src/docxEngine/xml-utils.ts | 64 | - |
| UTIL-DOC-DOC-CONVERT-339 | UTIL | [] | src/docxEngine/xml-utils.ts | 81 | - |
| UTIL-DOC-DOC-CONVERT-340 | UTIL | [] | src/docxEngine/xml-utils.ts | 93 | - |
| UTIL-DOC-DOC-CONVERT-341 | UTIL | [] | src/docxEngine/xml-utils.ts | 111 | - |
| UTIL-DOC-DOC-CONVERT-342 | UTIL | [] | src/docxEngine/xml-utils.ts | 137 | - |
| UTIL-DOC-DOC-CONVERT-343 | UTIL | [] | src/docxEngine/xml-utils.ts | 159 | - |
| UTIL-DOC-DOC-CONVERT-344 | UTIL | [] | src/docxEngine/xml-utils.ts | 179 | - |
| UTIL-DOC-DOC-CONVERT-345 | UTIL | [] | src/docxEngine/xml-utils.ts | 202 | - |
| UTIL-DOC-DOC-CONVERT-346 | UTIL | [] | src/docxEngine/xml-utils.ts | 218 | - |
| UTIL-DOC-DOC-CONVERT-347 | UTIL | [] | src/docxEngine/xml-utils.ts | 231 | - |
| UTIL-DOC-DOC-CONVERT-348 | UTIL | [] | src/docxEngine/xml-utils.ts | 251 | - |
| UTIL-DOC-DOC-CONVERT-524 | UTIL | [] | src/docxEngine/zip-load.ts | 63 | - |
| UTIL-DOC-DOC-CONVERT-523 | UTIL | [] | src/docxEngine/zip-load.ts | 124 | - |
| UTIL-DOC-DOC-CONVERT-536 | UTIL | [] | src/services/docService.ts | 342 | - |
| BR-DOC-DATA-005-API-DOC-DOC-CONVERT-017 | API | BR-DOC-DATA-005 | src/services/docService.ts | 455 | - |
| BR-DOC-DATA-005-API-DOC-DOC-CONVERT-018 | API | BR-DOC-DATA-005 | src/services/docService.ts | 476 | - |
| UTIL-DOC-DOC-CONVERT-537 | UTIL | [] | src/services/docService.ts | 499 | - |
| UTIL-DOC-DOC-CONVERT-538 | UTIL | [] | src/services/docService.ts | 523 | - |
| BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-343 | EFFECT | BR-DOC-DATA-005 | src/services/docService.ts | 539 | - |
| BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-344 | EFFECT | BR-DOC-DATA-005 | src/services/docService.ts | 566 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-001 | API | BR-DOC-STATE-001 | src/services/docService.ts | 596 | - |
| UTIL-DOC-DOC-EDIT-529 | UTIL | [] | src/services/docService.ts | 627 | - |
| UTIL-DOC-DOC-EDIT-530 | UTIL | [] | src/services/docService.ts | 640 | - |
| UTIL-DOC-DOC-EDIT-531 | UTIL | [] | src/services/docService.ts | 665 | - |
| UTIL-DOC-DOC-EDIT-532 | UTIL | [] | src/services/docService.ts | 678 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-002 | API | BR-DOC-STATE-001 | src/services/docService.ts | 694 | - |
| UTIL-DOC-DOC-EDIT-533 | UTIL | [] | src/services/docService.ts | 720 | - |
| UTIL-DOC-DOC-EDIT-534 | UTIL | [] | src/services/docService.ts | 736 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-003 | API | BR-DOC-STATE-001 | src/services/docService.ts | 752 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-334 | QUERY | BR-DOC-DATA-002 | src/services/docService.ts | 794 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-004 | API | BR-DOC-STATE-001 | src/services/docService.ts | 841 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-005 | API | BR-DOC-STATE-001 | src/services/docService.ts | 876 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-006 | API | BR-DOC-STATE-001 | src/services/docService.ts | 901 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-007 | API | BR-DOC-STATE-001 | src/services/docService.ts | 934 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-008 | API | BR-DOC-STATE-001 | src/services/docService.ts | 959 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-009 | API | BR-DOC-STATE-001 | src/services/docService.ts | 992 | - |
| UTIL-DOC-DOC-EDIT-535 | UTIL | [] | src/services/docServicePptx.ts | 413 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-010 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 435 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-013 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 455 | - |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-340 | EFFECT | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 467 | - |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-341 | EFFECT | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 487 | - |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-342 | EFFECT | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 499 | - |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-335 | QUERY | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 511 | - |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-336 | QUERY | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 532 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-012 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 552 | - |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-011 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 570 | - |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-337 | QUERY | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 586 | - |
| BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-338 | QUERY | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 602 | - |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-014 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 617 | - |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-015 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 646 | - |
| BR-DE-DATA-001-EFFECT-DOC-DOC-CONVERT-345 | EFFECT | BR-DE-DATA-001 | src/services/docServicePptx.ts | 676 | - |
| BR-DE-DATA-001-API-DOC-DOC-CONVERT-019 | API | BR-DE-DATA-001 | src/services/docServicePptx.ts | 691 | - |
| BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-339 | QUERY | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 721 | - |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-016 | API | BR-DOC-STATE-001 | src/services/docServicePptx.ts | 736 | - |
| BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-011 | DATA | BR-DOC-DATA-003 | src-tauri/src/doc/block_backfill.rs | 26 | - |
| BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-003 | DATA | BR-DOC-DATA-003 | src-tauri/src/doc/block_backfill.rs | 212 | - |
| BR-DOC-DATA-003-GUARD-DOC-DOC-CONVERT-015 | GUARD | BR-DOC-DATA-003 | src-tauri/src/doc/block_backfill.rs | 259 | - |
| BR-DOC-STATE-001-RB-DOC-DOC-CONVERT-001 | RB | BR-DOC-STATE-001 | src-tauri/src/doc/convert.rs | 54 | - |
| BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001 | GUARD | BR-DOC-DATA-001 | src-tauri/src/doc/convert.rs | 87 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-008 | DATA | BR-DOC-DATA-002 term_ref: TERM-DOC-005 | src-tauri/src/doc/docx_cell_shading.rs | 7 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-016 | IO | BR-DOC-DATA-002, BR-DOC-DATA-003 | src-tauri/src/doc/edit_chain.rs | 41 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-004 | IO | BR-DOC-DATA-002 | src-tauri/src/doc/edit_chain.rs | 82 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-021, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-021 | IO | BR-DOC-DATA-002, BR-DOC-DATA-003 | src-tauri/src/doc/edit_chain.rs | 105 | - |
| BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-001 | IO | BR-DOC-DATA-001 | src-tauri/src/doc/edit_chain.rs | 137 | - |
| BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-002 | IO | BR-DOC-DATA-001 | src-tauri/src/doc/edit_chain.rs | 150 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-009, BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-009 | DATA | BR-DOC-DATA-002, BR-DOC-DATA-003 | src-tauri/src/doc/image_media.rs | 39 | - |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-011, BR-WS-DATA-001-GUARD-DOC-DOC-CONVERT-011 | GUARD | BR-DOC-DATA-002, BR-WS-DATA-001 term_ref: TERM-ED-008, TERM-WS-001 | src-tauri/src/doc/image_media.rs | 335 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-015, BR-WS-DATA-001-IO-DOC-DOC-CONVERT-015 | IO | BR-DOC-DATA-002, BR-WS-DATA-001 term_ref: TERM-ED-008, TERM-WS-001 | src-tauri/src/doc/image_media.rs | 569 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-012 | IO | BR-DOC-DATA-002 term_ref: TERM-ED-008 | src-tauri/src/doc/image_media.rs | 671 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-013, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-013 | IO | BR-DOC-DATA-002, BR-DOC-DATA-003 term_ref: TERM-ED-008 | src-tauri/src/doc/image_media.rs | 767 | - |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-014 | GUARD | BR-DOC-DATA-002 term_ref: TERM-ED-008 | src-tauri/src/doc/image_media.rs | 1497 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-190 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/archive.rs | 51 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-191 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/archive.rs | 103 | - |
| UTIL-DOC-DOC-CONVERT-207 | UTIL | [] | src-tauri/src/doc/native_docx/archive.rs | 167 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-192 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/blank.rs | 226 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-326 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/blank.rs | 337 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-327 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/blank.rs | 351 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-005 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/body.rs | 104 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-001 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/body.rs | 162 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-006 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/body.rs | 258 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-021 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/html.rs | 779 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-024 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/images.rs | 231 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-196 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/layout.rs | 267 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-201 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/layout.rs | 497 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-017 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/layout.rs | 654 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-208 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/layout.rs | 719 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-197 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/layout.rs | 851 | - |
| BR-DOC-DATA-001-QUERY-DOC-DOC-CONVERT-002 | QUERY | BR-DOC-DATA-001 | src-tauri/src/doc/native_docx/markdown.rs | 19 | - |
| BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-025 | RB | BR-DOC-DATA-001 | src-tauri/src/doc/native_docx/markdown.rs | 170 | - |
| BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-026 | RB | BR-DOC-DATA-001 | src-tauri/src/doc/native_docx/markdown.rs | 417 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-007 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/math.rs | 389 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-008 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/math.rs | 870 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-210 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/ooxml_validator.rs | 310 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-194, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-194 | RB | BR-DOC-DATA-002, BR-DOC-DATA-003 | src-tauri/src/doc/native_docx/patch.rs | 29 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-195 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/patch.rs | 632 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-204 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/protected_text.rs | 435 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-215 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/protected_text.rs | 562 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-216 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/protected_text.rs | 619 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-240 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/quality_check.rs | 90 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-020 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read.rs | 42 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-211 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read.rs | 61 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-193, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-193 | RB | BR-DOC-DATA-002, BR-DOC-DATA-003 | src-tauri/src/doc/native_docx/read.rs | 557 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-217 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read.rs | 614 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-010 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read_paragraphs.rs | 325 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-210 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read_paragraphs.rs | 536 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-009 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read_runs.rs | 340 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-011 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read_tables.rs | 256 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-212 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/read_tables.rs | 394 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-012 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sdt.rs | 138 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-014 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sdt.rs | 216 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-213 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sdt.rs | 250 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-218 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sdt.rs | 321 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-199 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sections.rs | 604 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-016 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sections.rs | 849 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-018 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sections.rs | 1038 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-019 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/sections.rs | 1086 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-003 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/styles.rs | 90 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-002 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/styles.rs | 522 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-004 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/styles.rs | 782 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-211 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/text_patch.rs | 142 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-013 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/toc.rs | 175 | - |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-214 | QUERY | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/toc.rs | 260 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-015 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/toc.rs | 312 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-205 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/toc.rs | 558 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-206 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/toc.rs | 650 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-022 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/write_blocks.rs | 315 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-023 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx/write_blocks.rs | 584 | - |
| UTIL-DOC-DOC-CONVERT-001 | UTIL | [] | src-tauri/src/doc/native_docx/xml.rs | 5 | - |
| UTIL-DOC-DOC-CONVERT-002 | UTIL | [] | src-tauri/src/doc/native_docx/xml.rs | 41 | - |
| UTIL-DOC-DOC-CONVERT-003 | UTIL | [] | src-tauri/src/doc/native_docx/xml.rs | 104 | - |
| UTIL-DOC-DOC-CONVERT-004 | UTIL | [] | src-tauri/src/doc/native_docx/xml.rs | 195 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-012 | DATA | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx.rs | 79 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-198 | DATA | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx.rs | 193 | - |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-200 | RB | BR-DOC-DATA-002 | src-tauri/src/doc/native_docx.rs | 206 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-332 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/charts.rs | 143 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-330 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/charts.rs | 304 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-331 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/charts.rs | 389 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-302 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/reader.rs | 292 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-333 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/reader.rs | 386 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/reader.rs | 1131 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-311 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/structure.rs | 46 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-312 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/structure.rs | 364 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-313 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/structure.rs | 438 | - |
| BR-DOC-DATA-004-IO-DOC-DOC-CONVERT-301 | IO | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/writer_parts.rs | 9 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-304 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/writer_parts.rs | 185 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-334 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 535 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-323 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 698 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-324 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 822 | - |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-230 | GUARD | BR-DOC-DATA-002 term_ref: TERM-DOC-006 | src-tauri/src/doc/pptx_validator.rs | 263 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-213 | IO | BR-DOC-DATA-002 | src-tauri/src/doc/routes.rs | 391 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246 | IO | BR-DOC-DATA-002, BR-DOC-DATA-003 term_ref: TERM-DOC-002, TERM-DOC-003 | src-tauri/src/doc/routes.rs | 427 | - |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | BR-DOC-DATA-002, BR-DOC-DATA-003 term_ref: TERM-DOC-001, TERM-DOC-002, TERM-DOC-006, TERM-DOC-007 | src-tauri/src/doc/routes.rs | 572 | - |
| BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-261 | RB | BR-DOC-DATA-003 | src-tauri/src/doc/routes.rs | 828 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-001 | DATA | BR-DOC-DATA-002 | src-tauri/src/doc/style_subset.rs | 71 | - |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-002 | DATA | BR-DOC-DATA-002 | src-tauri/src/doc/style_subset.rs | 97 | - |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-308 | RB | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_formula.rs | 3017 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-322 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_formula.rs | 3159 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-320 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_formula.rs | 3835 | - |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-321 | RB | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_formula.rs | 3982 | - |
| UTIL-DOC-DOC-CONVERT-334 | UTIL | [] | src-tauri/src/doc/xlsx_styles.rs | 144 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-304 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_styles.rs | 232 | - |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-310 | EFFECT | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_styles.rs | 1664 | - |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-325 | QUERY | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_styles.rs | 2100 | - |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-309 | RB | BR-DOC-DATA-004 | src-tauri/src/doc/xlsx_validator.rs | 467 | - |

#### ED-DECOR

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-ED-DATA-003-RB-ED-ED-DECOR-093 | RB | BR-ED-DATA-003 term_ref: TERM-ED-002 | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 27 | - |
| BR-ED-STATE-002-EFFECT-ED-ED-DECOR-520 | EFFECT | BR-ED-STATE-002 | src/components/ed/extensions/DiffDecorationExtension.ts | 26 | - |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-460 | QUERY | BR-ED-STATE-002 | src/components/ed/extensions/DiffDecorationExtension.ts | 84 | - |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-461 | QUERY | BR-ED-STATE-002 | src/components/ed/extensions/DiffDecorationExtension.ts | 108 | - |
| BR-ED-STATE-002-RB-ED-ED-DECOR-001 | RB | BR-ED-STATE-002 term_ref: TERM-ED-002, TERM-ED-003 | src/components/ed/extensions/DiffDecorationExtension.ts | 179 | - |
| BR-ED-STATE-002-EFFECT-ED-ED-DECOR-521 | EFFECT | BR-ED-STATE-002 | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 37 | - |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-462 | QUERY | BR-ED-STATE-002 | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 56 | - |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-463 | QUERY | BR-ED-STATE-002 | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 113 | - |

#### ED-EDIT

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-454 | QUERY | BR-ED-DATA-004 | src/components/ed/CommentsPanel.tsx | 97 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-501 | EFFECT | BR-ED-DATA-004 | src/components/ed/CommentsPanel.tsx | 172 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-502 | EFFECT | BR-ED-DATA-004 | src/components/ed/CommentsPanel.tsx | 227 | - |
| UTIL-ED-ED-EDIT-344 | UTIL | [] | src/components/ed/CommentsPanel.tsx | 278 | - |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114 | EFFECT | BR-DOC-DATA-002, BR-ED-DATA-003 | src/components/ed/CommentsPanel.tsx | 309 | - |
| BR-ED-DATA-012-EFFECT-ED-ED-EDIT-319 | EFFECT | BR-ED-DATA-012 term_ref: TERM-ED-014 | src/components/ed/DocLockOverlay.tsx | 6 | - |
| UTIL-ED-ED-EDIT-185 | UTIL | [] | src/components/ed/Editor.tsx | 342 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-441 | EFFECT | BR-CORE-STATE-001 | src/components/ed/Editor.tsx | 594 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-442 | EFFECT | BR-CORE-STATE-001 | src/components/ed/Editor.tsx | 629 | - |
| UTIL-ED-ED-EDIT-186 | UTIL | [] | src/components/ed/Editor.tsx | 701 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-482 | EFFECT | BR-ED-DATA-015 | src/components/ed/Editor.tsx | 721 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-483 | EFFECT | BR-ED-DATA-015 | src/components/ed/Editor.tsx | 785 | - |
| UTIL-ED-ED-EDIT-187 | UTIL | [] | src/components/ed/Editor.tsx | 832 | - |
| UTIL-ED-ED-EDIT-188 | UTIL | [] | src/components/ed/Editor.tsx | 860 | - |
| UTIL-ED-ED-EDIT-189 | UTIL | [] | src/components/ed/Editor.tsx | 887 | - |
| UTIL-ED-ED-EDIT-190 | UTIL | [] | src/components/ed/Editor.tsx | 900 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-415 | QUERY | BR-ED-DATA-004 | src/components/ed/Editor.tsx | 954 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-416 | QUERY | BR-ED-DATA-004 | src/components/ed/Editor.tsx | 1020 | - |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-356, BR-ED-STATE-003-RB-ED-ED-EDIT-356 | RB | BR-CORE-STATE-001, BR-ED-STATE-003 | src/components/ed/Editor.tsx | 1102 | - |
| BR-ED-DATA-012-EFFECT-ED-ED-EDIT-121 | EFFECT | BR-ED-DATA-012 | src/components/ed/Editor.tsx | 1895 | - |
| BR-ED-STATE-001-RB-ED-ED-EDIT-385 | RB | BR-ED-STATE-001 | src/components/ed/EditorStatusBar.tsx | 45 | - |
| UTIL-ED-ED-EDIT-261 | UTIL | [] | src/components/ed/EditorToolbar.tsx | 627 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-365 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 707 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-366 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 741 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-367 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 775 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-368 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 793 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-369 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 972 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-359 | RB | BR-ED-DATA-005 | src/components/ed/EditorToolbar.tsx | 1118 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-386 | RB | BR-ED-DATA-003 | src/components/ed/FlowMinimap.tsx | 14 | - |
| UTIL-ED-ED-EDIT-345 | UTIL | [] | src/components/ed/FunctionPlotDialog.tsx | 36 | - |
| UTIL-ED-ED-EDIT-346 | UTIL | [] | src/components/ed/FunctionPlotDialog.tsx | 72 | - |
| BR-ED-DATA-003-API-ED-ED-EDIT-366 | API | BR-ED-DATA-003 | src/components/ed/FunctionPlotDialog.tsx | 100 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-364 | RB | BR-ED-DATA-003 | src/components/ed/FunctionPlotDialog.tsx | 149 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-100 | EFFECT | BR-ED-DATA-003 | src/components/ed/HeaderFooterInlineBar.tsx | 36 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-317, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-317 | EFFECT | BR-ED-DATA-003, BR-DOC-DATA-002 | src/components/ed/HeaderFooterRichEditor.tsx | 13 | - |
| UTIL-ED-ED-EDIT-374 | UTIL | [] | src/components/ed/HeaderFooterRichEditor.tsx | 145 | - |
| UTIL-ED-ED-EDIT-375 | UTIL | [] | src/components/ed/HeaderFooterRichEditor.tsx | 296 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-378 | RB | BR-ED-DATA-001 | src/components/ed/HeaderFooterRichEditor.tsx | 372 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-531 | EFFECT | BR-ED-DATA-004 | src/components/ed/HorizontalRuler.tsx | 49 | - |
| UTIL-ED-ED-EDIT-255 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 90 | - |
| UTIL-ED-ED-EDIT-256 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 104 | - |
| UTIL-ED-ED-EDIT-257 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 118 | - |
| UTIL-ED-ED-EDIT-258 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 133 | - |
| UTIL-ED-ED-EDIT-259 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 167 | - |
| UTIL-ED-ED-EDIT-260 | UTIL | [] | src/components/ed/HorizontalRuler.tsx | 181 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-099 | EFFECT | BR-ED-DATA-003 | src/components/ed/HorizontalRuler.tsx | 295 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170 | EFFECT | BR-ED-DATA-010, BR-PRV-DATA-004 | src/components/ed/HtmlCanvasEditor.tsx | 84 | PRV-VIEW |
| BR-ED-DATA-010-RB-ED-ED-EDIT-393 | RB | BR-ED-DATA-010 | src/components/ed/HtmlCanvasEditor.tsx | 145 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-024, BR-ED-DATA-003-RB-ED-ED-EDIT-024 | RB | BR-ED-DATA-001, BR-ED-DATA-003 | src/components/ed/ImageMoveControls.tsx | 47 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-320 | EFFECT | BR-ED-DATA-003 term_ref: TERM-ED-013 | src/components/ed/MultiPageSpreadView.tsx | 2 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-351 | RB | BR-ED-DATA-003 | src/components/ed/MultiPageSpreadView.tsx | 18 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-394 | RB | BR-ED-DATA-003 | src/components/ed/MusicScoreDialog.tsx | 67 | - |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-111, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-111 | EFFECT | BR-DOC-DATA-002, BR-ED-DATA-003 | src/components/ed/NotesEditorPanel.tsx | 43 | - |
| BR-ED-DATA-004-RB-ED-ED-EDIT-387 | RB | BR-ED-DATA-004 | src/components/ed/ObjectFloatingToolbar.tsx | 64 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-499 | EFFECT | BR-ED-DATA-007 | src/components/ed/ObjectPropertiesPanel.tsx | 78 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-453 | QUERY | BR-ED-DATA-007 | src/components/ed/ObjectPropertiesPanel.tsx | 160 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-500 | EFFECT | BR-ED-DATA-007 | src/components/ed/ObjectPropertiesPanel.tsx | 188 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-363 | RB | BR-ED-DATA-007 | src/components/ed/ObjectPropertiesPanel.tsx | 258 | - |
| UTIL-ED-ED-EDIT-266 | UTIL | [] | src/components/ed/OutlinePanel.tsx | 25 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-457 | EFFECT | BR-ED-DATA-004 | src/components/ed/OutlinePanel.tsx | 78 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-425 | QUERY | BR-ED-DATA-003 | src/components/ed/OutlinePanel.tsx | 106 | - |
| UTIL-ED-ED-EDIT-267 | UTIL | [] | src/components/ed/OutlinePanel.tsx | 185 | - |
| UTIL-ED-ED-EDIT-268 | UTIL | [] | src/components/ed/OutlinePanel.tsx | 218 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-426 | QUERY | BR-ED-DATA-004 | src/components/ed/OutlinePanel.tsx | 240 | - |
| BR-ED-DATA-004-RB-ED-ED-EDIT-358 | RB | BR-ED-DATA-004 | src/components/ed/OutlinePanel.tsx | 282 | - |
| UTIL-ED-ED-EDIT-376 | UTIL | [] | src/components/ed/PageThumbnailCard.tsx | 19 | - |
| UTIL-ED-ED-EDIT-377 | UTIL | [] | src/components/ed/PageThumbnailCard.tsx | 80 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-379 | RB | BR-ED-DATA-003 | src/components/ed/PageThumbnailCard.tsx | 190 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-098 | EFFECT | BR-ED-DATA-003 | src/components/ed/PasteOptionsChip.tsx | 39 | - |
| BR-ED-DATA-013-DATA-ED-ED-EDIT-354 | DATA | BR-ED-DATA-013 | src/components/ed/PlainTextEditor.tsx | 43 | - |
| UTIL-ED-ED-EDIT-078 | UTIL | [] | src/components/ed/PlainTextEditor.tsx | 60 | - |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-351 | QUERY | BR-ED-DATA-013 | src/components/ed/PlainTextEditor.tsx | 77 | - |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-352 | QUERY | BR-ED-DATA-013 | src/components/ed/PlainTextEditor.tsx | 95 | - |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-353 | QUERY | BR-ED-DATA-013 | src/components/ed/PlainTextEditor.tsx | 108 | - |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-357 | QUERY | BR-ED-DATA-013 | src/components/ed/PlainTextEditor.tsx | 182 | - |
| BR-ED-DATA-013-RB-ED-ED-EDIT-348, BR-ED-STATE-003-RB-ED-ED-EDIT-348, BR-DE-DATA-001-RB-ED-ED-EDIT-348 | RB | BR-ED-DATA-013, BR-ED-STATE-003, BR-DE-DATA-001 | src/components/ed/PlainTextEditor.tsx | 224 | DE-DIFF |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 term_ref: TERM-DOC-006 | src/components/ed/PptxEditor.tsx | 199 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-313, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-313 | EFFECT | BR-ED-DATA-003, BR-DE-STATE-001 | src/components/ed/ReviewDocks.tsx | 11 | DE-DIFF |
| BR-DE-DATA-001-RB-ED-ED-EDIT-395 | RB | BR-DE-DATA-001 | src/components/ed/ReviewDocks.tsx | 114 | - |
| BR-DE-DATA-001-RB-ED-ED-EDIT-396 | RB | BR-DE-DATA-001 | src/components/ed/ReviewDocks.tsx | 242 | - |
| UTIL-ED-ED-EDIT-427 | UTIL | [] | src/components/ed/RibbonContextualTabs.tsx | 176 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-397 | RB | BR-ED-DATA-005 | src/components/ed/RibbonContextualTabs.tsx | 4024 | - |
| BR-ED-DATA-004-RB-ED-ED-EDIT-392 | RB | BR-ED-DATA-004 | src/components/ed/RulerChrome.tsx | 31 | - |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301 | RB | BR-DOC-DATA-004, BR-ED-DATA-011, BR-DE-DATA-004 term_ref: TERM-DOC-007 | src/components/ed/SheetEditor.tsx | 271 | - |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-354, BR-ED-DATA-011-RB-ED-ED-EDIT-354, BR-DE-DATA-004-RB-ED-ED-EDIT-354 | RB | BR-DOC-DATA-004, BR-ED-DATA-011, BR-DE-DATA-004 | src/components/ed/SheetEditor.tsx | 298 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-312, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-312 | EFFECT | BR-ED-DATA-003, BR-DOC-DATA-002 | src/components/ed/StylesGalleryDock.tsx | 16 | - |
| UTIL-ED-ED-EDIT-428 | UTIL | [] | src/components/ed/StylesGalleryDock.tsx | 71 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-019 | RB | BR-ED-DATA-007 term_ref: TERM-ED-007 | src/components/ed/TableMoveControls.tsx | 78 | - |
| UTIL-ED-ED-EDIT-429 | UTIL | [] | src/components/ed/VisualDiagramDialog.tsx | 44 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-398 | RB | BR-ED-DATA-003 | src/components/ed/VisualDiagramDialog.tsx | 90 | - |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-535 | EFFECT | BR-ED-DATA-005 | src/components/ed/assistAdoption.ts | 30 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-315 | EFFECT | BR-ED-DATA-003 term_ref: TERM-ED-015 | src/components/ed/captionHelper.ts | 5 | - |
| BR-ED-DATA-016-QUERY-ED-ED-EDIT-446 | QUERY | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 102 | - |
| BR-ED-DATA-016-QUERY-ED-ED-EDIT-447 | QUERY | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 143 | - |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-484 | EFFECT | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 198 | - |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-485 | EFFECT | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 277 | - |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-486 | EFFECT | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 354 | - |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-487 | EFFECT | BR-ED-DATA-016 | src/components/ed/captionHelper.ts | 383 | - |
| BR-ED-DATA-012-DATA-ED-ED-EDIT-314 | DATA | BR-ED-DATA-012 term_ref: TERM-ED-013, TERM-ED-014 | src/components/ed/docEncryption.ts | 2 | - |
| UTIL-ED-ED-EDIT-079 | UTIL | [] | src/components/ed/docEncryption.ts | 32 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-096 | RB | BR-ED-DATA-003 | src/components/ed/edCommands.ts | 340 | - |
| UTIL-ED-ED-EDIT-084 | UTIL | [] | src/components/ed/edCommands.ts | 356 | - |
| UTIL-ED-ED-EDIT-085 | UTIL | [] | src/components/ed/edCommands.ts | 371 | - |
| UTIL-ED-ED-EDIT-080 | UTIL | [] | src/components/ed/edCommands.ts | 385 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-536 | EFFECT | BR-ED-STATE-001 | src/components/ed/editorComposeGuard.ts | 27 | - |
| UTIL-ED-ED-EDIT-393 | UTIL | [] | src/components/ed/editorHostRegistry.ts | 39 | - |
| UTIL-ED-ED-EDIT-394 | UTIL | [] | src/components/ed/editorHostRegistry.ts | 52 | - |
| BR-SYS-DATA-012-RB-ED-ED-EDIT-346 | RB | BR-SYS-DATA-012 | src/components/ed/editorHostRegistry.ts | 70 | PRV-VIEW |
| BR-SYS-DATA-012-GUARD-ED-ED-EDIT-347, BR-ED-STATE-001-GUARD-ED-ED-EDIT-347 | GUARD | BR-SYS-DATA-012, BR-ED-STATE-001 | src/components/ed/editorHostRegistry.ts | 99 | - |
| UTIL-ED-ED-EDIT-434 | UTIL | [] | src/components/ed/exportTargets.ts | 19 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-506 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 94 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-507 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 106 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-508 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 118 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-457 | QUERY | BR-ED-DATA-004 | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 131 | - |
| UTIL-ED-ED-EDIT-347 | UTIL | [] | src/components/ed/extensions/BlockIdExtension.ts | 48 | - |
| UTIL-ED-ED-EDIT-348 | UTIL | [] | src/components/ed/extensions/BlockIdExtension.ts | 61 | - |
| UTIL-ED-ED-EDIT-349 | UTIL | [] | src/components/ed/extensions/BlockIdExtension.ts | 77 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-509 | EFFECT | BR-ED-DATA-001 | src/components/ed/extensions/BlockIdExtension.ts | 113 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-001 | DATA | BR-ED-DATA-001 term_ref: TERM-ED-001 | src/components/ed/extensions/BlockIdExtension.ts | 164 | - |
| UTIL-ED-ED-EDIT-248 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 194 | - |
| UTIL-ED-ED-EDIT-249 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 206 | - |
| UTIL-ED-ED-EDIT-250 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 218 | - |
| UTIL-ED-ED-EDIT-251 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 230 | - |
| UTIL-ED-ED-EDIT-252 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 275 | - |
| UTIL-ED-ED-EDIT-253 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 291 | - |
| UTIL-ED-ED-EDIT-254 | UTIL | [] | src/components/ed/extensions/ColumnChart.ts | 374 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-154, BR-DOC-DATA-002-DATA-ED-ED-EDIT-154 | DATA | BR-ED-DATA-001, BR-DOC-DATA-002 term_ref: TERM-ED-017 | src/components/ed/extensions/CoverPage.ts | 6 | - |
| UTIL-ED-ED-EDIT-436 | UTIL | [] | src/components/ed/extensions/EmbeddedComponent.ts | 10 | - |
| UTIL-ED-ED-EDIT-437 | UTIL | [] | src/components/ed/extensions/EmbeddedComponent.ts | 30 | - |
| BR-ED-DATA-009-DATA-ED-ED-EDIT-026 | DATA | BR-ED-DATA-009 term_ref: TERM-ED-009 | src/components/ed/extensions/EmbeddedComponent.ts | 50 | - |
| UTIL-ED-ED-EDIT-395 | UTIL | [] | src/components/ed/extensions/FontSize.ts | 14 | - |
| UTIL-ED-ED-EDIT-396 | UTIL | [] | src/components/ed/extensions/FontSize.ts | 39 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-532 | EFFECT | BR-ED-DATA-003 | src/components/ed/extensions/ImageIdExtension.ts | 12 | - |
| UTIL-ED-ED-EDIT-420 | UTIL | [] | src/components/ed/extensions/MathNode.ts | 11 | - |
| UTIL-ED-ED-EDIT-438 | UTIL | [] | src/components/ed/extensions/ObjectSelection.ts | 27 | - |
| UTIL-ED-ED-EDIT-439 | UTIL | [] | src/components/ed/extensions/ObjectSelection.ts | 101 | - |
| UTIL-ED-ED-EDIT-419 | UTIL | [] | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 10 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-357 | EFFECT | BR-ED-DATA-003 | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 92 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-103, BR-ED-DATA-007-DATA-ED-ED-EDIT-103 | DATA | BR-ED-DATA-003, BR-ED-DATA-007 | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 230 | - |
| UTIL-ED-ED-EDIT-156 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 126 | - |
| UTIL-ED-ED-EDIT-157 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 174 | - |
| UTIL-ED-ED-EDIT-158 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 196 | - |
| UTIL-ED-ED-EDIT-159 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 230 | - |
| UTIL-ED-ED-EDIT-160 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 270 | - |
| UTIL-ED-ED-EDIT-161 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 285 | - |
| UTIL-ED-ED-EDIT-162 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 305 | - |
| UTIL-ED-ED-EDIT-163 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 325 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-043 | QUERY | BR-ED-DATA-003 term_ref: TERM-ED-018 | src/components/ed/extensions/Pagination.ts | 377 | - |
| UTIL-ED-ED-EDIT-081 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 399 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-384 | QUERY | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 416 | - |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-348 | GUARD | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 435 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-358 | QUERY | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 452 | - |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-019 | GUARD | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 579 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-400 | EFFECT | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 717 | - |
| UTIL-ED-ED-EDIT-164 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 940 | - |
| UTIL-ED-ED-EDIT-165 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 979 | - |
| UTIL-ED-ED-EDIT-166 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 999 | - |
| UTIL-ED-ED-EDIT-167 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 1024 | - |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-020 | GUARD | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 1137 | - |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-018 | GUARD | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 1193 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-038 | DATA | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 1240 | - |
| UTIL-ED-ED-EDIT-168 | UTIL | [] | src/components/ed/extensions/Pagination.ts | 1445 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-005 | RB | BR-ED-DATA-003 | src/components/ed/extensions/Pagination.ts | 1859 | - |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-537 | EFFECT | BR-DOC-DATA-002 | src/components/ed/extensions/ProtectedDocxObject.ts | 25 | - |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-041, BR-DOC-DATA-002-GUARD-ED-ED-EDIT-041 | GUARD | BR-ED-DATA-003, BR-DOC-DATA-002 | src/components/ed/extensions/ProtectedDocxObject.ts | 114 | - |
| UTIL-ED-ED-EDIT-232 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 61 | - |
| UTIL-ED-ED-EDIT-233 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 81 | - |
| UTIL-ED-ED-EDIT-234 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 133 | - |
| UTIL-ED-ED-EDIT-235 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 149 | - |
| UTIL-ED-ED-EDIT-236 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 194 | - |
| UTIL-ED-ED-EDIT-237 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 213 | - |
| UTIL-ED-ED-EDIT-238 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 252 | - |
| UTIL-ED-ED-EDIT-239 | UTIL | [] | src/components/ed/extensions/ResizableImage.ts | 266 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-020, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-020 | EFFECT | BR-ED-DATA-003, BR-ED-STATE-001 term_ref: TERM-ED-008 | src/components/ed/extensions/ResizableImage.ts | 289 | - |
| UTIL-ED-ED-EDIT-301 | UTIL | [] | src/components/ed/extensions/SelectionPersistExtension.ts | 50 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-458 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/SelectionPersistExtension.ts | 68 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-459 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/SelectionPersistExtension.ts | 81 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-460 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/SelectionPersistExtension.ts | 99 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-461 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/SelectionPersistExtension.ts | 113 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-462 | EFFECT | BR-ED-DATA-004 | src/components/ed/extensions/SelectionPersistExtension.ts | 134 | - |
| UTIL-ED-ED-EDIT-378 | UTIL | [] | src/components/ed/extensions/TableCellShading.ts | 8 | - |
| UTIL-ED-ED-EDIT-379 | UTIL | [] | src/components/ed/extensions/TableCellShading.ts | 29 | - |
| UTIL-ED-ED-EDIT-380 | UTIL | [] | src/components/ed/extensions/TableCellShading.ts | 43 | - |
| BR-ED-DATA-007-DATA-ED-ED-EDIT-018 | DATA | BR-ED-DATA-007 term_ref: TERM-ED-007, TERM-DOC-005 | src/components/ed/extensions/TableCellShading.ts | 61 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-002, BR-ED-DATA-007-DATA-ED-ED-EDIT-002 | DATA | BR-ED-DATA-001, BR-ED-DATA-007 term_ref: TERM-ED-001, TERM-ED-007 | src/components/ed/extensions/TableIdExtension.ts | 18 | - |
| UTIL-ED-ED-EDIT-331 | UTIL | [] | src/components/ed/extensions/TocBlock.ts | 41 | - |
| UTIL-ED-ED-EDIT-332 | UTIL | [] | src/components/ed/extensions/TocBlock.ts | 55 | - |
| UTIL-ED-ED-EDIT-333 | UTIL | [] | src/components/ed/extensions/TocBlock.ts | 102 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-452 | QUERY | BR-ED-DATA-003 | src/components/ed/extensions/TocBlock.ts | 122 | - |
| BR-ED-DATA-003-API-ED-ED-EDIT-365 | API | BR-ED-DATA-003 | src/components/ed/extensions/TocBlock.ts | 141 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-399 | RB | BR-ED-DATA-001 | src/components/ed/extensions/index.ts | 341 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-376 | QUERY | BR-ED-DATA-003 | src/components/ed/extensions/paginationFastPath.ts | 39 | - |
| UTIL-ED-ED-EDIT-421 | UTIL | [] | src/components/ed/extensions/paginationFastPath.ts | 85 | - |
| UTIL-ED-ED-EDIT-191 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 44 | - |
| UTIL-ED-ED-EDIT-192 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 87 | - |
| UTIL-ED-ED-EDIT-193 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 113 | - |
| UTIL-ED-ED-EDIT-194 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 145 | - |
| UTIL-ED-ED-EDIT-195 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 174 | - |
| UTIL-ED-ED-EDIT-196 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 225 | - |
| UTIL-ED-ED-EDIT-197 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 256 | - |
| UTIL-ED-ED-EDIT-198 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 272 | - |
| UTIL-ED-ED-EDIT-199 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 287 | - |
| UTIL-ED-ED-EDIT-200 | UTIL | [] | src/components/ed/extensions/paginationViewportAnchor.ts | 303 | - |
| UTIL-ED-ED-EDIT-397 | UTIL | [] | src/components/ed/extensions/prosemirrorPerf.ts | 32 | - |
| UTIL-ED-ED-EDIT-398 | UTIL | [] | src/components/ed/extensions/prosemirrorPerf.ts | 87 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-092 | RB | BR-ED-DATA-003 | src/components/ed/extensions/prosemirrorPerf.ts | 124 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-397 | EFFECT | BR-ED-DATA-003 | src/components/ed/extensions/prosemirrorPerf.ts | 138 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-398 | EFFECT | BR-ED-DATA-003 | src/components/ed/extensions/prosemirrorPerf.ts | 157 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-400 | RB | BR-ED-DATA-001 | src/components/ed/extensions/shapeHandles.ts | 8 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-311 | DATA | BR-ED-DATA-003 term_ref: TERM-ED-010, TERM-ED-011, TERM-ED-012 | src/components/ed/extensions/verticalTextLayout.ts | 2 | - |
| UTIL-ED-ED-EDIT-295 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 45 | - |
| UTIL-ED-ED-EDIT-296 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 75 | - |
| UTIL-ED-ED-EDIT-297 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 117 | - |
| UTIL-ED-ED-EDIT-298 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 132 | - |
| UTIL-ED-ED-EDIT-299 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 151 | - |
| UTIL-ED-ED-EDIT-300 | UTIL | [] | src/components/ed/extensions/verticalTextLayout.ts | 184 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-174 | EFFECT | BR-ED-DATA-010 | src/components/ed/html/HtmlFindReplaceBar.tsx | 5 | - |
| BR-ED-DATA-010-RB-ED-ED-EDIT-352 | RB | BR-ED-DATA-010 | src/components/ed/html/HtmlFindReplaceBar.tsx | 27 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-175 | EFFECT | BR-ED-DATA-010 | src/components/ed/html/HtmlInlinePrompt.tsx | 4 | - |
| BR-ED-DATA-010-RB-ED-ED-EDIT-353 | RB | BR-ED-DATA-010 | src/components/ed/html/HtmlInlinePrompt.tsx | 24 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-171 | EFFECT | BR-ED-DATA-010, BR-PRV-DATA-004 | src/components/ed/html/HtmlRibbon.tsx | 19 | PRV-VIEW |
| BR-ED-DATA-010-RB-ED-ED-EDIT-381 | RB | BR-ED-DATA-010 | src/components/ed/html/HtmlRibbon.tsx | 127 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-176 | DATA | BR-ED-DATA-010 | src/components/ed/html/htmlExport.ts | 5 | - |
| UTIL-ED-ED-EDIT-440 | UTIL | [] | src/components/ed/html/htmlExport.ts | 76 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-368 | API | BR-ED-DATA-010 | src/components/ed/html/htmlExport.ts | 162 | - |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-173 | QUERY | BR-ED-DATA-010 | src/components/ed/html/htmlSourceSync.ts | 5 | - |
| UTIL-ED-ED-EDIT-082 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 30 | - |
| UTIL-ED-ED-EDIT-211 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 62 | - |
| UTIL-ED-ED-EDIT-212 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 116 | - |
| UTIL-ED-ED-EDIT-213 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 144 | - |
| UTIL-ED-ED-EDIT-214 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 169 | - |
| UTIL-ED-ED-EDIT-215 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 198 | - |
| UTIL-ED-ED-EDIT-216 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 263 | - |
| UTIL-ED-ED-EDIT-217 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 320 | - |
| UTIL-ED-ED-EDIT-218 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 336 | - |
| UTIL-ED-ED-EDIT-219 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 354 | - |
| UTIL-ED-ED-EDIT-220 | UTIL | [] | src/components/ed/html/htmlSourceSync.ts | 369 | - |
| UTIL-ED-ED-EDIT-422 | UTIL | [] | src/components/ed/insertGalleryPresets.ts | 1125 | - |
| UTIL-ED-ED-EDIT-281 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 110 | - |
| UTIL-ED-ED-EDIT-282 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 140 | - |
| UTIL-ED-ED-EDIT-283 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 157 | - |
| UTIL-ED-ED-EDIT-284 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 181 | - |
| BR-ED-DATA-006-DATA-ED-ED-EDIT-014, BR-ED-DATA-009-DATA-ED-ED-EDIT-014 | DATA | BR-ED-DATA-006, BR-ED-DATA-009 | src/components/ed/markdown/markdownCodec.ts | 224 | - |
| UTIL-ED-ED-EDIT-285 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 327 | - |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015, BR-ED-DATA-005-GUARD-ED-ED-EDIT-015, BR-ED-DATA-009-GUARD-ED-ED-EDIT-015 | GUARD | BR-ED-VERIFY-001, BR-ED-DATA-005, BR-ED-DATA-009 | src/components/ed/markdown/markdownCodec.ts | 352 | - |
| UTIL-ED-ED-EDIT-286 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 407 | - |
| UTIL-ED-ED-EDIT-287 | UTIL | [] | src/components/ed/markdown/markdownCodec.ts | 435 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-316 | DATA | BR-ED-DATA-003 | src/components/ed/noteSettings.ts | 4 | - |
| UTIL-ED-ED-EDIT-368 | UTIL | [] | src/components/ed/noteSettings.ts | 70 | - |
| UTIL-ED-ED-EDIT-369 | UTIL | [] | src/components/ed/noteSettings.ts | 89 | - |
| UTIL-ED-ED-EDIT-370 | UTIL | [] | src/components/ed/noteSettings.ts | 103 | - |
| BR-ED-DATA-015-QUERY-ED-ED-EDIT-444 | QUERY | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 68 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-474 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 82 | - |
| UTIL-ED-ED-EDIT-113 | UTIL | [] | src/components/ed/pasteOptions.ts | 97 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-475 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 124 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-476 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 137 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-477 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 161 | - |
| BR-ED-DATA-015-QUERY-ED-ED-EDIT-445 | QUERY | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 177 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-478 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 190 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-479 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 205 | - |
| UTIL-ED-ED-EDIT-127 | UTIL | [] | src/components/ed/pasteOptions.ts | 224 | - |
| UTIL-ED-ED-EDIT-128 | UTIL | [] | src/components/ed/pasteOptions.ts | 238 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-097, BR-ED-DATA-003-RB-ED-ED-EDIT-097 | RB | BR-ED-DATA-001, BR-ED-DATA-003 | src/components/ed/pasteOptions.ts | 264 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-480 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 326 | - |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-481 | EFFECT | BR-ED-DATA-015 | src/components/ed/pasteOptions.ts | 342 | - |
| UTIL-ED-ED-EDIT-129 | UTIL | [] | src/components/ed/pasteOptions.ts | 359 | - |
| UTIL-ED-ED-EDIT-130 | UTIL | [] | src/components/ed/pasteOptions.ts | 388 | - |
| UTIL-ED-ED-EDIT-131 | UTIL | [] | src/components/ed/pasteOptions.ts | 411 | - |
| UTIL-ED-ED-EDIT-132 | UTIL | [] | src/components/ed/pasteOptions.ts | 489 | - |
| UTIL-ED-ED-EDIT-133 | UTIL | [] | src/components/ed/pasteOptions.ts | 525 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-401 | RB | BR-ED-DATA-003 | src/components/ed/pptx/ChartDataModal.tsx | 12 | - |
| UTIL-ED-ED-EDIT-435 | UTIL | [] | src/components/ed/pptx/PptxInlineAiPopover.tsx | 49 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-402 | RB | BR-ED-DATA-003 | src/components/ed/pptx/PptxInlineAiPopover.tsx | 95 | - |
| UTIL-ED-ED-EDIT-432 | UTIL | [] | src/components/ed/pptx/PptxRibbon.tsx | 209 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-382 | RB | BR-ED-DATA-003 | src/components/ed/pptx/PptxRibbon.tsx | 492 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-389 | RB | BR-ED-DATA-003 | src/components/ed/pptx/SlideCanvasStage.tsx | 151 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-390 | RB | BR-ED-DATA-003 | src/components/ed/pptx/SlideInspectorDrawer.tsx | 351 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-391 | RB | BR-ED-DATA-003 | src/components/ed/pptx/SlideNotesDrawer.tsx | 4 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-388 | RB | BR-ED-DATA-003 | src/components/ed/pptx/SlideThumbnailRail.tsx | 101 | - |
| UTIL-ED-ED-EDIT-221 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 25 | - |
| UTIL-ED-ED-EDIT-222 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 42 | - |
| UTIL-ED-ED-EDIT-223 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 165 | - |
| UTIL-ED-ED-EDIT-224 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 231 | - |
| UTIL-ED-ED-EDIT-225 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 322 | - |
| UTIL-ED-ED-EDIT-226 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 352 | - |
| UTIL-ED-ED-EDIT-227 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 385 | - |
| UTIL-ED-ED-EDIT-228 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 424 | - |
| UTIL-ED-ED-EDIT-229 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 447 | - |
| UTIL-ED-ED-EDIT-230 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 465 | - |
| UTIL-ED-ED-EDIT-231 | UTIL | [] | src/components/ed/pptx/SlideshowOverlay.tsx | 483 | - |
| BR-ED-DATA-017-RB-ED-ED-EDIT-360 | RB | BR-ED-DATA-017 | src/components/ed/pptx/SlideshowOverlay.tsx | 552 | - |
| UTIL-ED-ED-EDIT-412 | UTIL | [] | src/components/ed/pptx/aiPrompts.ts | 23 | - |
| UTIL-ED-ED-EDIT-413 | UTIL | [] | src/components/ed/pptx/aiPrompts.ts | 63 | - |
| UTIL-ED-ED-EDIT-201 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 26 | - |
| UTIL-ED-ED-EDIT-202 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 82 | - |
| UTIL-ED-ED-EDIT-203 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 166 | - |
| UTIL-ED-ED-EDIT-204 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 191 | - |
| UTIL-ED-ED-EDIT-205 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 204 | - |
| UTIL-ED-ED-EDIT-206 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 231 | - |
| UTIL-ED-ED-EDIT-207 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 263 | - |
| UTIL-ED-ED-EDIT-208 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 305 | - |
| UTIL-ED-ED-EDIT-209 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 338 | - |
| UTIL-ED-ED-EDIT-210 | UTIL | [] | src/components/ed/pptx/canvasMath.ts | 365 | - |
| UTIL-ED-ED-EDIT-416 | UTIL | [] | src/components/ed/pptx/elementMatch.ts | 39 | - |
| UTIL-ED-ED-EDIT-417 | UTIL | [] | src/components/ed/pptx/incrementalPreview.ts | 22 | - |
| UTIL-ED-ED-EDIT-414 | UTIL | [] | src/components/ed/pptx/outlineMarkdown.ts | 23 | - |
| UTIL-ED-ED-EDIT-415 | UTIL | [] | src/components/ed/pptx/outlineMarkdown.ts | 59 | - |
| UTIL-ED-ED-EDIT-169 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 32 | - |
| UTIL-ED-ED-EDIT-170 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 75 | - |
| UTIL-ED-ED-EDIT-171 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 105 | - |
| UTIL-ED-ED-EDIT-172 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 156 | - |
| UTIL-ED-ED-EDIT-173 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 245 | - |
| UTIL-ED-ED-EDIT-174 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 368 | - |
| BR-ED-DATA-017-QUERY-ED-ED-EDIT-448 | QUERY | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 471 | - |
| BR-ED-DATA-017-API-ED-ED-EDIT-363 | API | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 554 | - |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-488 | EFFECT | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 612 | - |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-489 | EFFECT | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 635 | - |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-490 | EFFECT | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 650 | - |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-491 | EFFECT | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 665 | - |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-492 | EFFECT | BR-ED-DATA-017 | src/components/ed/pptx/pptxExport.ts | 680 | - |
| UTIL-ED-ED-EDIT-175 | UTIL | [] | src/components/ed/pptx/pptxExport.ts | 699 | - |
| UTIL-ED-ED-EDIT-381 | UTIL | [] | src/components/ed/pptx/syncGuards.ts | 14 | - |
| UTIL-ED-ED-EDIT-382 | UTIL | [] | src/components/ed/pptx/syncGuards.ts | 30 | - |
| UTIL-ED-ED-EDIT-383 | UTIL | [] | src/components/ed/pptx/syncGuards.ts | 53 | - |
| UTIL-ED-ED-EDIT-288 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 43 | - |
| UTIL-ED-ED-EDIT-289 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 97 | - |
| UTIL-ED-ED-EDIT-290 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 125 | - |
| UTIL-ED-ED-EDIT-291 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 154 | - |
| UTIL-ED-ED-EDIT-292 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 205 | - |
| UTIL-ED-ED-EDIT-293 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 234 | - |
| UTIL-ED-ED-EDIT-294 | UTIL | [] | src/components/ed/pptx/textEditMath.ts | 291 | - |
| UTIL-ED-ED-EDIT-410 | UTIL | [] | src/components/ed/pptx/types.ts | 6 | - |
| UTIL-ED-ED-EDIT-411 | UTIL | [] | src/components/ed/pptx/types.ts | 18 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-101 | EFFECT | BR-ED-DATA-003 | src/components/ed/printLinks.ts | 18 | - |
| UTIL-ED-ED-EDIT-083 | UTIL | [] | src/components/ed/richDocDiffAdapter.ts | 15 | - |
| UTIL-ED-ED-EDIT-441 | UTIL | [] | src/components/ed/richDocDiffAdapter.ts | 59 | - |
| BR-DE-DATA-001-RB-ED-ED-EDIT-403 | RB | BR-DE-DATA-001 | src/components/ed/richDocDiffAdapter.ts | 130 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-383 | RB | BR-ED-DATA-007 | src/components/ed/sheet/SheetRibbon.tsx | 39 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-384 | RB | BR-ED-DATA-011 | src/components/ed/sheet/SheetTabBar.tsx | 33 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-340 | RB | BR-ED-DATA-011 | src/components/ed/sheet/hooks/useSheetClipboard.ts | 36 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-342 | RB | BR-ED-DATA-011 | src/components/ed/sheet/hooks/useSheetDataActions.ts | 76 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-341 | RB | BR-ED-DATA-011 | src/components/ed/sheet/hooks/useSheetKeyboard.ts | 59 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-404 | RB | BR-ED-DATA-007 | src/components/ed/sheet/hooks/useSheetPointerMachine.ts | 143 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-343 | RB | BR-ED-DATA-011 | src/components/ed/sheet/hooks/useSheetViewport.ts | 36 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-405 | RB | BR-ED-DATA-007 | src/components/ed/sheet/overlays/CellInlineEditor.tsx | 29 | - |
| UTIL-ED-ED-SHEET-338 | UTIL | [] | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | 79 | - |
| UTIL-ED-ED-SHEET-339 | UTIL | [] | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | 102 | - |
| UTIL-ED-ED-SHEET-340 | UTIL | [] | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | 124 | - |
| UTIL-ED-ED-SHEET-341 | UTIL | [] | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | 144 | - |
| UTIL-ED-ED-SHEET-342 | UTIL | [] | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | 201 | - |
| UTIL-ED-ED-EDIT-430 | UTIL | [] | src/components/ed/sheet/overlays/FormulaAutocomplete.tsx | 89 | - |
| UTIL-ED-ED-EDIT-431 | UTIL | [] | src/components/ed/sheet/overlays/FormulaAutocomplete.tsx | 135 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-406 | RB | BR-ED-DATA-011 | src/components/ed/sheet/overlays/SheetDiffOverlay.tsx | 21 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-407 | RB | BR-ED-DATA-007 | src/components/ed/sheet/ribbon/SheetRibbonContext.tsx | 31 | - |
| UTIL-ED-ED-EDIT-424 | UTIL | [] | src/components/ed/sheet/ribbon/types.ts | 80 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-374 | RB | BR-ED-DATA-005 | src/components/ed/sheet/sheetToolbarParts.tsx | 63 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-375 | RB | BR-ED-DATA-005 | src/components/ed/sheet/sheetToolbarParts.tsx | 102 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-376 | RB | BR-ED-DATA-005 | src/components/ed/sheet/sheetToolbarParts.tsx | 126 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-377 | RB | BR-ED-DATA-005 | src/components/ed/sheet/sheetToolbarParts.tsx | 264 | - |
| UTIL-ED-ED-EDIT-423 | UTIL | [] | src/components/ed/unsavedChangesModel.ts | 55 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-408 | RB | BR-ED-DATA-003 | src/components/ed/useViewportCenterZoom.ts | 60 | - |
| UTIL-ED-ED-EDIT-350 | UTIL | [] | src/components/ed/zoom.ts | 12 | - |
| UTIL-ED-ED-EDIT-351 | UTIL | [] | src/components/ed/zoom.ts | 27 | - |
| UTIL-ED-ED-EDIT-352 | UTIL | [] | src/components/ed/zoom.ts | 40 | - |
| UTIL-ED-ED-EDIT-353 | UTIL | [] | src/components/ed/zoom.ts | 57 | - |
| UTIL-ED-ED-EDIT-046 | UTIL | [] | src/documentLayout/cjkTypography.ts | 34 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-107 | RB | BR-ED-DATA-003 | src/documentLayout/cjkTypography.ts | 65 | - |
| UTIL-ED-ED-EDIT-047 | UTIL | [] | src/documentLayout/dom-range.ts | 6 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-374 | EFFECT | BR-ED-DATA-003 | src/documentLayout/editorAdapter.ts | 62 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-032 | RB | BR-ED-DATA-003 | src/documentLayout/editorAdapter.ts | 95 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-037 | RB | BR-ED-DATA-003 | src/documentLayout/editorFonts.ts | 6 | - |
| UTIL-ED-ED-EDIT-053 | UTIL | [] | src/documentLayout/engine.ts | 45 | - |
| UTIL-ED-ED-EDIT-052 | UTIL | [] | src/documentLayout/engine.ts | 86 | - |
| UTIL-ED-ED-EDIT-051 | UTIL | [] | src/documentLayout/engine.ts | 113 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-031 | RB | BR-ED-DATA-003 | src/documentLayout/engine.ts | 130 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-039, BR-PRV-DATA-002-RB-ED-ED-EDIT-039 | RB | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/engine.ts | 177 | - |
| UTIL-ED-ED-EDIT-050 | UTIL | [] | src/documentLayout/engine.ts | 209 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-033 | RB | BR-ED-DATA-003 | src/documentLayout/engine.ts | 281 | - |
| UTIL-ED-ED-EDIT-045 | UTIL | [] | src/documentLayout/fonts.ts | 237 | - |
| UTIL-ED-ED-EDIT-044 | UTIL | [] | src/documentLayout/fonts.ts | 330 | - |
| UTIL-ED-ED-EDIT-048 | UTIL | [] | src/documentLayout/formula.ts | 5 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-373 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pageObjects.ts | 27 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-372 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pageObjects.ts | 138 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-035 | RB | BR-ED-DATA-003 | src/documentLayout/pageObjects.ts | 222 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-052, BR-PRV-DATA-002-RB-ED-ED-EDIT-052 | RB | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/pagination-lines.ts | 30 | PRV-VIEW |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-368 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 84 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-367 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 109 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-366 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 306 | - |
| UTIL-ED-ED-EDIT-041 | UTIL | [] | src/documentLayout/pagination-lines.ts | 462 | - |
| UTIL-ED-ED-EDIT-040 | UTIL | [] | src/documentLayout/pagination-lines.ts | 528 | - |
| UTIL-ED-ED-EDIT-039 | UTIL | [] | src/documentLayout/pagination-lines.ts | 629 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-362 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 652 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-361 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 709 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-360 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 730 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-359 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-lines.ts | 798 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-040 | RB | BR-ED-DATA-003 | src/documentLayout/pagination-loop.ts | 18 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-365 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 20 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-053, BR-PRV-DATA-002-RB-ED-ED-EDIT-053 | RB | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/pagination-measure.ts | 32 | PRV-VIEW |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-364 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 261 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-371 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 287 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-370 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 330 | - |
| UTIL-ED-ED-EDIT-043 | UTIL | [] | src/documentLayout/pagination-measure.ts | 376 | - |
| UTIL-ED-ED-EDIT-042 | UTIL | [] | src/documentLayout/pagination-measure.ts | 409 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-363 | QUERY | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 423 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-369 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-measure.ts | 449 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-050, BR-PRV-DATA-002-RB-ED-ED-EDIT-050 | RB | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/pagination-sections.ts | 16 | PRV-VIEW |
| UTIL-ED-ED-EDIT-001 | UTIL | [] | src/documentLayout/pagination-sections.ts | 41 | - |
| UTIL-ED-ED-EDIT-002 | UTIL | [] | src/documentLayout/pagination-sections.ts | 61 | - |
| UTIL-ED-ED-EDIT-003 | UTIL | [] | src/documentLayout/pagination-sections.ts | 78 | - |
| UTIL-ED-ED-EDIT-004 | UTIL | [] | src/documentLayout/pagination-sections.ts | 92 | - |
| UTIL-ED-ED-EDIT-005 | UTIL | [] | src/documentLayout/pagination-sections.ts | 113 | - |
| UTIL-ED-ED-EDIT-006 | UTIL | [] | src/documentLayout/pagination-sections.ts | 143 | - |
| UTIL-ED-ED-EDIT-007 | UTIL | [] | src/documentLayout/pagination-sections.ts | 162 | - |
| UTIL-ED-ED-EDIT-008 | UTIL | [] | src/documentLayout/pagination-sections.ts | 178 | - |
| UTIL-ED-ED-EDIT-009 | UTIL | [] | src/documentLayout/pagination-sections.ts | 202 | - |
| UTIL-ED-ED-EDIT-010 | UTIL | [] | src/documentLayout/pagination-sections.ts | 217 | - |
| UTIL-ED-ED-EDIT-011 | UTIL | [] | src/documentLayout/pagination-sections.ts | 254 | - |
| UTIL-ED-ED-EDIT-012 | UTIL | [] | src/documentLayout/pagination-sections.ts | 274 | - |
| UTIL-ED-ED-EDIT-013 | UTIL | [] | src/documentLayout/pagination-sections.ts | 371 | - |
| UTIL-ED-ED-EDIT-014 | UTIL | [] | src/documentLayout/pagination-sections.ts | 436 | - |
| UTIL-ED-ED-EDIT-015 | UTIL | [] | src/documentLayout/pagination-sections.ts | 473 | - |
| UTIL-ED-ED-EDIT-016 | UTIL | [] | src/documentLayout/pagination-sections.ts | 506 | - |
| UTIL-ED-ED-EDIT-017 | UTIL | [] | src/documentLayout/pagination-sections.ts | 554 | - |
| UTIL-ED-ED-EDIT-018 | UTIL | [] | src/documentLayout/pagination-sections.ts | 626 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-358 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-sections.ts | 663 | - |
| UTIL-ED-ED-EDIT-019 | UTIL | [] | src/documentLayout/pagination-slices.ts | 17 | - |
| UTIL-ED-ED-EDIT-020 | UTIL | [] | src/documentLayout/pagination-slices.ts | 37 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-359 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-slices.ts | 64 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-360 | EFFECT | BR-ED-DATA-003 | src/documentLayout/pagination-slices.ts | 94 | - |
| UTIL-ED-ED-EDIT-021 | UTIL | [] | src/documentLayout/pagination-slices.ts | 122 | - |
| UTIL-ED-ED-EDIT-022 | UTIL | [] | src/documentLayout/pagination-slices.ts | 160 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-051, BR-PRV-DATA-002-RB-ED-ED-EDIT-051 | RB | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/pagination-slices.ts | 272 | PRV-VIEW |
| UTIL-ED-ED-EDIT-023 | UTIL | [] | src/documentLayout/pagination-slices.ts | 1560 | - |
| UTIL-ED-ED-EDIT-024 | UTIL | [] | src/documentLayout/pagination-slices.ts | 1586 | - |
| UTIL-ED-ED-EDIT-025 | UTIL | [] | src/documentLayout/pagination-slices.ts | 1604 | - |
| UTIL-ED-ED-EDIT-026 | UTIL | [] | src/documentLayout/pagination-slices.ts | 1625 | - |
| UTIL-ED-ED-EDIT-027 | UTIL | [] | src/documentLayout/pagination-slices.ts | 1652 | - |
| UTIL-ED-ED-EDIT-049 | UTIL | [] | src/documentLayout/previewAdapter.ts | 16 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-034 | RB | BR-ED-DATA-003 | src/documentLayout/resources.ts | 3 | - |
| UTIL-ED-ED-EDIT-038 | UTIL | [] | src/documentLayout/semantics.ts | 49 | - |
| UTIL-ED-ED-EDIT-037 | UTIL | [] | src/documentLayout/semantics.ts | 105 | - |
| UTIL-ED-ED-EDIT-036 | UTIL | [] | src/documentLayout/semantics.ts | 186 | - |
| UTIL-ED-ED-EDIT-035 | UTIL | [] | src/documentLayout/semantics.ts | 195 | - |
| UTIL-ED-ED-EDIT-034 | UTIL | [] | src/documentLayout/semantics.ts | 233 | - |
| UTIL-ED-ED-EDIT-033 | UTIL | [] | src/documentLayout/semantics.ts | 253 | - |
| UTIL-ED-ED-EDIT-032 | UTIL | [] | src/documentLayout/semantics.ts | 284 | - |
| UTIL-ED-ED-EDIT-031 | UTIL | [] | src/documentLayout/semantics.ts | 300 | - |
| UTIL-ED-ED-EDIT-030 | UTIL | [] | src/documentLayout/semantics.ts | 320 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-030 | RB | BR-DOC-DATA-002 | src/documentLayout/semantics.ts | 368 | - |
| UTIL-ED-ED-EDIT-029 | UTIL | [] | src/documentLayout/semantics.ts | 553 | - |
| UTIL-ED-ED-EDIT-028 | UTIL | [] | src/documentLayout/semantics.ts | 575 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-036 | RB | BR-ED-DATA-003 | src/documentLayout/semantics.ts | 625 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-038, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-038 | QUERY | BR-ED-DATA-003, BR-PRV-DATA-002 | src/documentLayout/tocNavigation.ts | 20 | PRV-VIEW |
| UTIL-DOC-DOC-CONVERT-408 | UTIL | [] | src/docxEngine/blockAnchors.ts | 69 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-365 | EFFECT | BR-ED-DATA-001 | src/docxEngine/blockAnchors.ts | 87 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-364 | EFFECT | BR-ED-DATA-001 | src/docxEngine/blockAnchors.ts | 116 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-363 | EFFECT | BR-ED-DATA-001 | src/docxEngine/blockAnchors.ts | 142 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-362 | EFFECT | BR-ED-DATA-001 | src/docxEngine/blockAnchors.ts | 168 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-361 | EFFECT | BR-ED-DATA-001 | src/docxEngine/blockAnchors.ts | 194 | - |
| UTIL-DOC-DOC-CONVERT-407 | UTIL | [] | src/docxEngine/blockAnchors.ts | 220 | - |
| UTIL-DOC-DOC-CONVERT-406 | UTIL | [] | src/docxEngine/blockAnchors.ts | 245 | - |
| UTIL-DOC-DOC-CONVERT-405 | UTIL | [] | src/docxEngine/blockAnchors.ts | 268 | - |
| UTIL-DOC-DOC-CONVERT-404 | UTIL | [] | src/docxEngine/blockAnchors.ts | 298 | - |
| UTIL-DOC-DOC-CONVERT-403 | UTIL | [] | src/docxEngine/blockAnchors.ts | 317 | - |
| UTIL-DOC-DOC-CONVERT-402 | UTIL | [] | src/docxEngine/blockAnchors.ts | 355 | - |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-115, BR-ED-DATA-003-DATA-ED-ED-EDIT-115 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/commentsPatch.ts | 59 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-112, BR-ED-DATA-003-RB-ED-ED-EDIT-112 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/documentThemes.ts | 65 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104 | RB | BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-DATA-007 | src/docxEngine/docxToPmJson.ts | 1515 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-108, BR-ED-DATA-003-RB-ED-ED-EDIT-108 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/headerFooterPatch.ts | 112 | - |
| BR-PRV-DATA-001-QUERY-ED-ED-EDIT-102, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-102, BR-ED-DATA-003-QUERY-ED-ED-EDIT-102 | QUERY | BR-PRV-DATA-001, BR-PRV-DATA-002, BR-ED-DATA-003 | src/docxEngine/index.ts | 169 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-109, BR-ED-DATA-003-RB-ED-ED-EDIT-109 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/notesPatch.ts | 98 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/pmToDocxPatch.ts | 2895 | - |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-153, BR-ED-DATA-003-DATA-ED-ED-EDIT-153 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/styleCascadeResolver.ts | 4 | - |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-106, BR-ED-DATA-003-RB-ED-ED-EDIT-106 | RB | BR-DOC-DATA-002, BR-ED-DATA-003 | src/docxEngine/styleRegistry.ts | 148 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-392 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 92 | - |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-110, BR-ED-DATA-003-DATA-ED-ED-EDIT-110 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 term_ref: TERM-ED-016 | src/docxEngine/v2SessionStore.ts | 119 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-391 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 161 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-373 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 188 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-372 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 200 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-371 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 223 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-390 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 235 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-389 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 249 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-388 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 263 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-387 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 282 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-386 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 299 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-370 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 317 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-385 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 329 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-384 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 348 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-383 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 367 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-382 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 387 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-381 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 408 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-380 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 425 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-369 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 467 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-368 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 501 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-379 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 535 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-378 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 570 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-367 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 589 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-377 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 622 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-366 | QUERY | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 637 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-376 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 651 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-375 | EFFECT | BR-ED-DATA-011 | src/docxEngine/v2SessionStore.ts | 675 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136 | EFFECT | BR-CORE-STATE-001, BR-ED-DATA-001 | src/docxUde/adapters.ts | 52 | - |
| UTIL-ED-ED-EDIT-066 | UTIL | [] | src/docxUde/adapters.ts | 68 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-503 | EFFECT | BR-CORE-STATE-001 | src/docxUde/adapters.ts | 547 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-455 | QUERY | BR-CORE-STATE-001 | src/docxUde/adapters.ts | 854 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-504 | EFFECT | BR-CORE-STATE-001 | src/docxUde/adapters.ts | 881 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-456 | QUERY | BR-CORE-STATE-001 | src/docxUde/adapters.ts | 933 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-505 | EFFECT | BR-CORE-STATE-001 | src/docxUde/adapters.ts | 960 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-007-EFFECT-ED-ED-EDIT-138 | EFFECT | BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-DATA-007 | src/docxUde/blockAndObjectOps.ts | 42 | - |
| UTIL-ED-ED-EDIT-067 | UTIL | [] | src/docxUde/blockAndObjectOps.ts | 57 | - |
| UTIL-ED-ED-EDIT-334 | UTIL | [] | src/docxUde/blockAndObjectOps.ts | 121 | - |
| UTIL-ED-ED-EDIT-335 | UTIL | [] | src/docxUde/blockAndObjectOps.ts | 320 | - |
| UTIL-ED-ED-EDIT-336 | UTIL | [] | src/docxUde/blockAndObjectOps.ts | 409 | - |
| UTIL-ED-ED-EDIT-337 | UTIL | [] | src/docxUde/blockAndObjectOps.ts | 889 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-496 | EFFECT | BR-ED-DATA-001 | src/docxUde/blockAndObjectOps.ts | 933 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-152, BR-AG-DATA-018-DATA-ED-ED-EDIT-152 | DATA | BR-ED-DATA-001, BR-AG-DATA-018 term_ref: TERM-ED-020 | src/docxUde/catalogRegistry.ts | 7 | AG-TOOL |
| BR-ED-DATA-014-EFFECT-ED-ED-EDIT-473 | EFFECT | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 104 | - |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-439 | QUERY | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 121 | - |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-440 | QUERY | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 161 | - |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-441 | QUERY | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 179 | - |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-442 | QUERY | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 192 | - |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-443 | QUERY | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 205 | - |
| BR-ED-DATA-014-API-ED-ED-EDIT-362 | API | BR-ED-DATA-014 | src/docxUde/catalogRegistry.ts | 234 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-133 | DATA | BR-ED-DATA-001 | src/docxUde/charIndexMap.ts | 14 | - |
| UTIL-ED-ED-EDIT-384 | UTIL | [] | src/docxUde/charIndexMap.ts | 81 | - |
| UTIL-ED-ED-EDIT-385 | UTIL | [] | src/docxUde/charIndexMap.ts | 189 | - |
| UTIL-ED-ED-EDIT-386 | UTIL | [] | src/docxUde/charIndexMap.ts | 456 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-143, BR-CORE-STATE-001-DATA-ED-ED-EDIT-143 | DATA | BR-ED-DATA-001, BR-CORE-STATE-001 | src/docxUde/fingerprint.ts | 5 | - |
| UTIL-ED-ED-EDIT-068 | UTIL | [] | src/docxUde/fingerprint.ts | 24 | - |
| UTIL-ED-ED-EDIT-089 | UTIL | [] | src/docxUde/fingerprint.ts | 45 | - |
| UTIL-ED-ED-EDIT-418 | UTIL | [] | src/docxUde/fingerprint.ts | 93 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-142, BR-DOC-DATA-002-DATA-ED-ED-EDIT-142 | DATA | BR-ED-DATA-003, BR-DOC-DATA-002 | src/docxUde/linter.ts | 7 | - |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-467 | QUERY | BR-ED-DATA-001 | src/docxUde/linter.ts | 54 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-141, BR-ED-DATA-003-DATA-ED-ED-EDIT-141 | DATA | BR-ED-DATA-001, BR-ED-DATA-003 | src/docxUde/projector.ts | 9 | - |
| UTIL-ED-ED-EDIT-387 | UTIL | [] | src/docxUde/projector.ts | 106 | - |
| UTIL-ED-ED-EDIT-388 | UTIL | [] | src/docxUde/projector.ts | 161 | - |
| UTIL-ED-ED-EDIT-389 | UTIL | [] | src/docxUde/projector.ts | 363 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-140, BR-ED-DATA-003-DATA-ED-ED-EDIT-140 | DATA | BR-ED-DATA-001, BR-ED-DATA-003 | src/docxUde/queryEngine.ts | 8 | - |
| UTIL-ED-ED-EDIT-354 | UTIL | [] | src/docxUde/queryEngine.ts | 93 | - |
| UTIL-ED-ED-EDIT-355 | UTIL | [] | src/docxUde/queryEngine.ts | 123 | - |
| UTIL-ED-ED-EDIT-356 | UTIL | [] | src/docxUde/queryEngine.ts | 312 | - |
| UTIL-ED-ED-EDIT-357 | UTIL | [] | src/docxUde/queryEngine.ts | 347 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-144, BR-ED-DATA-003-DATA-ED-ED-EDIT-144 | DATA | BR-ED-DATA-001, BR-ED-DATA-003 | src/docxUde/schema.ts | 7 | - |
| UTIL-ED-ED-EDIT-071 | UTIL | [] | src/docxUde/schema.ts | 22 | - |
| UTIL-ED-ED-EDIT-070 | UTIL | [] | src/docxUde/schema.ts | 38 | - |
| UTIL-ED-ED-EDIT-069 | UTIL | [] | src/docxUde/schema.ts | 51 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-139, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-139 | EFFECT | BR-ED-DATA-003, BR-CORE-STATE-001 | src/docxUde/sideDomains.ts | 19 | - |
| UTIL-ED-ED-EDIT-072 | UTIL | [] | src/docxUde/sideDomains.ts | 32 | - |
| UTIL-ED-ED-EDIT-090 | UTIL | [] | src/docxUde/sideDomains.ts | 60 | - |
| UTIL-ED-ED-EDIT-408 | UTIL | [] | src/docxUde/sideDomains.ts | 102 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-526 | EFFECT | BR-ED-DATA-001 | src/docxUde/sideDomains.ts | 285 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-134, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-134 | EFFECT | BR-ED-DATA-001, BR-CORE-STATE-001 | src/docxUde/spanOps.ts | 16 | - |
| UTIL-ED-ED-EDIT-073 | UTIL | [] | src/docxUde/spanOps.ts | 30 | - |
| UTIL-ED-ED-EDIT-409 | UTIL | [] | src/docxUde/spanOps.ts | 102 | - |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-527 | EFFECT | BR-ED-DATA-005 | src/docxUde/spanOps.ts | 401 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-135, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-135 | EFFECT | BR-CORE-STATE-001, BR-ED-DATA-001 | src/docxUde/state.ts | 31 | - |
| UTIL-ED-ED-EDIT-074 | UTIL | [] | src/docxUde/state.ts | 47 | - |
| UTIL-ED-ED-EDIT-091 | UTIL | [] | src/docxUde/state.ts | 73 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-528 | EFFECT | BR-CORE-STATE-001 | src/docxUde/state.ts | 478 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-529 | EFFECT | BR-CORE-STATE-001 | src/docxUde/state.ts | 682 | - |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-137, BR-ED-DATA-007-DATA-ED-ED-EDIT-137 | DATA | BR-ED-DATA-003, BR-ED-DATA-007 | src/docxUde/styleCascade.ts | 5 | - |
| UTIL-ED-ED-EDIT-358 | UTIL | [] | src/docxUde/styleCascade.ts | 65 | - |
| UTIL-ED-ED-EDIT-359 | UTIL | [] | src/docxUde/styleCascade.ts | 95 | - |
| UTIL-ED-ED-EDIT-360 | UTIL | [] | src/docxUde/styleCascade.ts | 143 | - |
| UTIL-ED-ED-EDIT-361 | UTIL | [] | src/docxUde/styleCascade.ts | 208 | - |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-145, BR-CORE-STATE-001-DATA-ED-ED-EDIT-145 | DATA | BR-ED-DATA-001, BR-CORE-STATE-001 | src/docxUde/types.ts | 6 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-166 | EFFECT | BR-ED-DATA-010 | src/htmlUde/codePane.tsx | 13 | - |
| BR-ED-DATA-010-RB-ED-ED-EDIT-355 | RB | BR-ED-DATA-010 | src/htmlUde/codePane.tsx | 41 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-172 | DATA | BR-ED-DATA-010 | src/htmlUde/envelope.ts | 6 | - |
| UTIL-ED-ED-EDIT-075 | UTIL | [] | src/htmlUde/envelope.ts | 31 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-530 | EFFECT | BR-ED-DATA-010 | src/htmlUde/envelope.ts | 66 | - |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-468 | QUERY | BR-ED-DATA-010 | src/htmlUde/envelope.ts | 103 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-165 | DATA | BR-ED-DATA-010 | src/htmlUde/index.ts | 2 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167 | DATA | BR-ED-DATA-010, BR-PRV-DATA-004 | src/htmlUde/inspectorRuntime.ts | 16 | PRV-VIEW |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-438 | QUERY | BR-ED-DATA-010 | src/htmlUde/inspectorRuntime.ts | 453 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-472 | EFFECT | BR-ED-DATA-010 | src/htmlUde/inspectorRuntime.ts | 493 | - |
| UTIL-ED-ED-EDIT-322 | UTIL | [] | src/htmlUde/inspectorRuntime.ts | 569 | - |
| UTIL-ED-ED-EDIT-323 | UTIL | [] | src/htmlUde/inspectorRuntime.ts | 725 | - |
| UTIL-ED-ED-EDIT-324 | UTIL | [] | src/htmlUde/inspectorRuntime.ts | 742 | - |
| UTIL-ED-ED-EDIT-325 | UTIL | [] | src/htmlUde/inspectorRuntime.ts | 779 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-361 | API | BR-ED-DATA-010 | src/htmlUde/inspectorRuntime.ts | 837 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-169 | DATA | BR-ED-DATA-010 | src/htmlUde/officePresets.ts | 5 | - |
| UTIL-ED-ED-EDIT-425 | UTIL | [] | src/htmlUde/officePresets.ts | 157 | - |
| UTIL-ED-ED-EDIT-426 | UTIL | [] | src/htmlUde/officePresets.ts | 270 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-163, BR-CORE-STATE-001-DATA-ED-ED-EDIT-163 | DATA | BR-ED-DATA-010, BR-CORE-STATE-001 | src/htmlUde/ops.ts | 17 | - |
| UTIL-ED-ED-EDIT-076 | UTIL | [] | src/htmlUde/ops.ts | 42 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-533 | EFFECT | BR-ED-DATA-010 | src/htmlUde/ops.ts | 393 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-534 | EFFECT | BR-ED-DATA-010 | src/htmlUde/ops.ts | 414 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-162 | DATA | BR-ED-DATA-010 | src/htmlUde/parseMap.ts | 5 | - |
| UTIL-ED-ED-EDIT-362 | UTIL | [] | src/htmlUde/parseMap.ts | 44 | - |
| UTIL-ED-ED-EDIT-363 | UTIL | [] | src/htmlUde/parseMap.ts | 155 | - |
| UTIL-ED-ED-EDIT-364 | UTIL | [] | src/htmlUde/parseMap.ts | 253 | - |
| UTIL-ED-ED-EDIT-365 | UTIL | [] | src/htmlUde/parseMap.ts | 284 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-164 | EFFECT | BR-ED-DATA-010, BR-CORE-STATE-001 | src/htmlUde/sessionStore.ts | 34 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-426 | EFFECT | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 94 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-427 | EFFECT | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 110 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-428 | EFFECT | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 130 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-429 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 151 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-430 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 166 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-412 | QUERY | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 241 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-431 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 254 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-432 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 319 | - |
| UTIL-ED-ED-EDIT-183 | UTIL | [] | src/htmlUde/sessionStore.ts | 344 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-413 | QUERY | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 415 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-414 | QUERY | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 428 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-433 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 441 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-434 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 463 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-435 | EFFECT | BR-CORE-STATE-001 | src/htmlUde/sessionStore.ts | 489 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-436 | EFFECT | BR-CORE-STATE-001 | src/htmlUde/sessionStore.ts | 524 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-437 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 551 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-438 | EFFECT | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 571 | - |
| UTIL-ED-ED-EDIT-184 | UTIL | [] | src/htmlUde/sessionStore.ts | 616 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-439 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 631 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-440 | EFFECT | BR-ED-DATA-011 | src/htmlUde/sessionStore.ts | 646 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-352 | API | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 685 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-353 | API | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 736 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-354 | API | BR-ED-DATA-010 | src/htmlUde/sessionStore.ts | 761 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-160, BR-CORE-STATE-001-DATA-ED-ED-EDIT-160 | DATA | BR-ED-DATA-010, BR-CORE-STATE-001 | src/htmlUde/types.ts | 2 | - |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-161 | DATA | BR-ED-DATA-010 | src/htmlUde/vault.ts | 9 | - |
| UTIL-ED-ED-EDIT-077 | UTIL | [] | src/htmlUde/vault.ts | 26 | - |
| UTIL-ED-ED-EDIT-092 | UTIL | [] | src/htmlUde/vault.ts | 49 | - |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-464 | QUERY | BR-ED-DATA-010 | src/htmlUde/vault.ts | 71 | - |
| UTIL-ED-ED-EDIT-390 | UTIL | [] | src/htmlUde/vault.ts | 94 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-522 | EFFECT | BR-ED-DATA-010 | src/htmlUde/vault.ts | 153 | - |
| UTIL-ED-ED-EDIT-401 | UTIL | [] | src/ooxmlShared/custgeom.ts | 43 | - |
| UTIL-ED-ED-EDIT-402 | UTIL | [] | src/ooxmlShared/custgeom.ts | 205 | - |
| UTIL-ED-ED-EDIT-264 | UTIL | [] | src/pptxEngine/v2SessionStore.ts | 20 | - |
| UTIL-ED-ED-EDIT-265 | UTIL | [] | src/pptxEngine/v2SessionStore.ts | 32 | - |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-120, BR-ED-DATA-003-DATA-ED-ED-EDIT-120 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 term_ref: TERM-DOC-006 | src/pptxEngine/v2SessionStore.ts | 47 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-377 | QUERY | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 76 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-344 | API | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 104 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-454 | EFFECT | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 132 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-455 | EFFECT | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 146 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-423 | QUERY | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 162 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-424 | QUERY | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 179 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-456 | EFFECT | BR-ED-DATA-011 | src/pptxEngine/v2SessionStore.ts | 194 | - |
| UTIL-ED-ED-EDIT-054 | UTIL | [] | src/services/docService.ts | 286 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-026 | RB | BR-ED-DATA-003 term_ref: TERM-ED-008 | src/services/docService.ts | 364 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-026 | EFFECT | BR-ED-DATA-003 term_ref: TERM-ED-008 | src/services/docService.ts | 383 | - |
| UTIL-ED-ED-EDIT-245 | UTIL | [] | src/services/edBlockOps.ts | 36 | - |
| UTIL-ED-ED-EDIT-246 | UTIL | [] | src/services/edBlockOps.ts | 126 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-419 | QUERY | BR-ED-DATA-005 | src/services/edBlockOps.ts | 176 | - |
| UTIL-ED-ED-EDIT-247 | UTIL | [] | src/services/edBlockOps.ts | 262 | - |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-420 | QUERY | BR-ED-DATA-001 | src/services/edBlockOps.ts | 634 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-448 | EFFECT | BR-ED-DATA-001 | src/services/edBlockOps.ts | 657 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-449 | EFFECT | BR-ED-DATA-001 | src/services/edBlockOps.ts | 671 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-450 | EFFECT | BR-ED-DATA-001 | src/services/edBlockOps.ts | 685 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-355 | API | BR-CORE-STATE-001 | src/services/edDraft.ts | 22 | - |
| UTIL-ED-ED-EDIT-240 | UTIL | [] | src/services/edDraft.ts | 56 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-356 | API | BR-CORE-STATE-001 | src/services/edDraft.ts | 72 | - |
| UTIL-ED-ED-EDIT-241 | UTIL | [] | src/services/edDraft.ts | 90 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-357 | API | BR-CORE-STATE-001 | src/services/edDraft.ts | 106 | - |
| UTIL-ED-ED-EDIT-242 | UTIL | [] | src/services/edDraft.ts | 126 | - |
| UTIL-ED-ED-EDIT-244 | UTIL | [] | src/services/edDraft.ts | 139 | - |
| UTIL-ED-ED-EDIT-243 | UTIL | [] | src/services/edDraft.ts | 152 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-358 | API | BR-CORE-STATE-001 | src/services/edDraft.ts | 167 | - |
| UTIL-ED-ED-EDIT-153 | UTIL | [] | src/services/edEditQueue.ts | 73 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-443 | EFFECT | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 90 | - |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-357 | RB | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 105 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-094 | RB | BR-ED-DATA-001 term_ref: TERM-ED-001, TERM-ED-005 | src/services/edEditQueue.ts | 146 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-444 | EFFECT | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 190 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-445 | EFFECT | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 220 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-446 | EFFECT | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 242 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-417 | QUERY | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 257 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-418 | QUERY | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 289 | - |
| UTIL-ED-ED-EDIT-154 | UTIL | [] | src/services/edEditQueue.ts | 304 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-447 | EFFECT | BR-CORE-STATE-001 | src/services/edEditQueue.ts | 327 | - |
| UTIL-ED-ED-EDIT-155 | UTIL | [] | src/services/edEditQueue.ts | 349 | - |
| UTIL-ED-ED-EDIT-399 | UTIL | [] | src/services/edFunctionPlot.ts | 69 | - |
| UTIL-ED-ED-EDIT-400 | UTIL | [] | src/services/edFunctionPlot.ts | 213 | - |
| UTIL-ED-ED-EDIT-433 | UTIL | [] | src/services/edGeoMapRender.ts | 254 | - |
| BR-ED-DATA-001-RB-ED-ED-EDIT-155, BR-AG-DATA-018-RB-ED-ED-EDIT-155 | RB | BR-ED-DATA-001, BR-AG-DATA-018 term_ref: TERM-ED-019 | src/services/edGeoMapRender.ts | 350 | AG-TOOL |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-120, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-120 | EFFECT | BR-CORE-STATE-001, BR-ED-DATA-001 | src/services/edHeadlessPm.ts | 168 | DE-DIFF |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-399 | EFFECT | BR-CORE-STATE-001 | src/services/edHeadlessPm.ts | 198 | - |
| UTIL-ED-ED-EDIT-407 | UTIL | [] | src/services/edHeadlessPm.ts | 224 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-524 | EFFECT | BR-ED-DATA-007 | src/services/edHeadlessPm.ts | 276 | - |
| BR-ED-DATA-010-API-ED-ED-EDIT-168, BR-AG-DATA-018-API-ED-ED-EDIT-168 | API | BR-ED-DATA-010, BR-AG-DATA-018 | src/services/edHtmlUdeBridge.ts | 20 | AG-TURN |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-465 | QUERY | BR-ED-DATA-010 | src/services/edHtmlUdeBridge.ts | 205 | - |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-466 | QUERY | BR-ED-DATA-010 | src/services/edHtmlUdeBridge.ts | 273 | - |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-523 | EFFECT | BR-ED-DATA-010 | src/services/edHtmlUdeBridge.ts | 523 | - |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-024, BR-ED-DATA-003-QUERY-ED-ED-EDIT-024 | QUERY | BR-ED-DATA-001, BR-ED-DATA-003 term_ref: TERM-ED-008 | src/services/edImageOps.ts | 251 | - |
| BR-SYS-DATA-006-RB-ED-ED-EDIT-027, BR-ED-DATA-003-RB-ED-ED-EDIT-027 | RB | BR-SYS-DATA-006, BR-ED-DATA-003 term_ref: TERM-SYS-002, TERM-ED-008 | src/services/edImageOps.ts | 279 | - |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-021, BR-ED-DATA-003-QUERY-ED-ED-EDIT-021 | QUERY | BR-ED-DATA-001, BR-ED-DATA-003 | src/services/edImageOps.ts | 624 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-022, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-022, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-022 | EFFECT | BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-STATE-001 | src/services/edImageOps.ts | 653 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-023, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-023, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-023 | EFFECT | BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-STATE-001 | src/services/edImageOps.ts | 694 | - |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-025, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-025, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-025 | EFFECT | BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-STATE-001 term_ref: TERM-ED-008 | src/services/edImageOps.ts | 785 | - |
| UTIL-ED-ED-EDIT-403 | UTIL | [] | src/services/edLayoutSections.ts | 18 | - |
| UTIL-ED-ED-EDIT-404 | UTIL | [] | src/services/edLayoutSections.ts | 73 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-401 | EFFECT | BR-CORE-STATE-001 | src/services/edLocate.ts | 37 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-388 | QUERY | BR-CORE-STATE-001 | src/services/edLocate.ts | 53 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-402 | EFFECT | BR-CORE-STATE-001 | src/services/edLocate.ts | 78 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-355 | EFFECT | BR-ED-STATE-003 | src/services/edLocate.ts | 93 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-393 | EFFECT | BR-CORE-STATE-001 | src/services/edLocate.ts | 109 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-394 | EFFECT | BR-ED-STATE-003 | src/services/edLocate.ts | 124 | - |
| BR-ED-DATA-013-EFFECT-ED-ED-EDIT-356 | EFFECT | BR-ED-DATA-013 | src/services/edLocate.ts | 142 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-395 | EFFECT | BR-ED-STATE-003 | src/services/edLocate.ts | 155 | - |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-382 | QUERY | BR-ED-STATE-003 | src/services/edLocate.ts | 170 | - |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-383 | QUERY | BR-ED-STATE-003 | src/services/edLocate.ts | 182 | - |
| UTIL-ED-ED-EDIT-093 | UTIL | [] | src/services/edLocate.ts | 210 | - |
| UTIL-ED-ED-EDIT-176 | UTIL | [] | src/services/edLocate.ts | 224 | - |
| UTIL-ED-ED-EDIT-177 | UTIL | [] | src/services/edLocate.ts | 313 | - |
| UTIL-ED-ED-EDIT-178 | UTIL | [] | src/services/edLocate.ts | 390 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-010 | QUERY | BR-ED-DATA-004 term_ref: TERM-ED-004, TERM-ED-005 | src/services/edLocate.ts | 422 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-381 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 451 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-389 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 483 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-390 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 497 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-391 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 511 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-392 | QUERY | BR-CORE-STATE-001 | src/services/edLocate.ts | 525 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-012 | EFFECT | BR-ED-STATE-001 term_ref: TERM-ED-001, TERM-ED-004 | src/services/edLocate.ts | 580 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-011 | EFFECT | BR-ED-STATE-001 term_ref: TERM-ED-001 | src/services/edLocate.ts | 620 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-396 | EFFECT | BR-ED-STATE-003 | src/services/edLocate.ts | 635 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-379 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 677 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-380 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 699 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-393 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 745 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-394 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 759 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-403 | EFFECT | BR-ED-DATA-004 | src/services/edLocate.ts | 811 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-404 | EFFECT | BR-ED-DATA-004 | src/services/edLocate.ts | 877 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-395 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 892 | - |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-405 | EFFECT | BR-ED-DATA-004 | src/services/edLocate.ts | 911 | - |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-396 | QUERY | BR-ED-DATA-004 | src/services/edLocate.ts | 925 | - |
| UTIL-ED-ED-EDIT-312 | UTIL | [] | src/services/edObjectActions.ts | 69 | - |
| UTIL-ED-ED-EDIT-313 | UTIL | [] | src/services/edObjectActions.ts | 81 | - |
| UTIL-ED-ED-EDIT-314 | UTIL | [] | src/services/edObjectActions.ts | 99 | - |
| UTIL-ED-ED-EDIT-315 | UTIL | [] | src/services/edObjectActions.ts | 118 | - |
| UTIL-ED-ED-EDIT-316 | UTIL | [] | src/services/edObjectActions.ts | 137 | - |
| UTIL-ED-ED-EDIT-317 | UTIL | [] | src/services/edObjectActions.ts | 153 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-428 | QUERY | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 14 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-464 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 29 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-465 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 56 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-466 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 72 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-467 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 88 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-468 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 121 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-469 | EFFECT | BR-ED-DATA-003 | src/services/edObjectCommands.ts | 172 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-180, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-180 | EFFECT | BR-CORE-STATE-001, BR-DE-DATA-001 term_ref: TERM-DE-001, TERM-ED-001 | src/services/edRichDocDiffRuntime.ts | 9 | DE-DIFF |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-516 | EFFECT | BR-ED-STATE-001 | src/services/edRichDocDiffRuntime.ts | 52 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-517 | EFFECT | BR-ED-STATE-001 | src/services/edRichDocDiffRuntime.ts | 168 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-518 | EFFECT | BR-ED-STATE-001 | src/services/edRichDocDiffRuntime.ts | 188 | - |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-519 | EFFECT | BR-ED-STATE-001 | src/services/edRichDocDiffRuntime.ts | 223 | - |
| UTIL-ED-ED-EDIT-179 | UTIL | [] | src/services/edService.ts | 258 | - |
| UTIL-ED-ED-EDIT-180 | UTIL | [] | src/services/edService.ts | 271 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-347 | API | BR-ED-DATA-011 | src/services/edService.ts | 283 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-348 | API | BR-ED-DATA-011 | src/services/edService.ts | 309 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-349 | API | BR-ED-DATA-011 | src/services/edService.ts | 323 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-405 | QUERY | BR-ED-DATA-011 | src/services/edService.ts | 361 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-350 | API | BR-ED-DATA-011 | src/services/edService.ts | 509 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-406 | QUERY | BR-ED-DATA-011 | src/services/edService.ts | 521 | - |
| UTIL-ED-ED-EDIT-181 | UTIL | [] | src/services/edService.ts | 629 | - |
| BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012 | RB | BR-ED-DATA-002, BR-ED-DATA-006 | src/services/edService.ts | 708 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013 | EFFECT | BR-ED-STATE-003, BR-ED-DATA-010 | src/services/edService.ts | 873 | - |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-016, BR-ED-DATA-006-GUARD-ED-ED-EDIT-016 | GUARD | BR-ED-VERIFY-001, BR-ED-DATA-006 | src/services/edService.ts | 960 | - |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044 | EFFECT | BR-DOC-DATA-002, BR-ED-DATA-003 | src/services/edService.ts | 1042 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-045, BR-ED-DATA-008-EFFECT-ED-ED-EDIT-045 | EFFECT | BR-ED-STATE-003, BR-ED-DATA-008 | src/services/edService.ts | 1224 | - |
| UTIL-ED-ED-EDIT-182 | UTIL | [] | src/services/edService.ts | 1595 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-310, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-310 | EFFECT | BR-CORE-STATE-001, BR-ED-DATA-003 | src/services/edService.ts | 1613 | DE-DIFF |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-411 | EFFECT | BR-ED-DATA-011 | src/services/edService.ts | 1731 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-351 | API | BR-CORE-STATE-001 | src/services/edService.ts | 1754 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-412 | EFFECT | BR-ED-DATA-011 | src/services/edService.ts | 1776 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-413 | EFFECT | BR-ED-DATA-011 | src/services/edService.ts | 1804 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-414 | EFFECT | BR-ED-STATE-003 | src/services/edService.ts | 1828 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-406 | EFFECT | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 52 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-407 | EFFECT | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 66 | - |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-397 | QUERY | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 82 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-398 | QUERY | BR-CORE-STATE-001 | src/services/edSessionAdapter.ts | 95 | - |
| BR-CORE-STATE-001-API-ED-ED-EDIT-346 | API | BR-CORE-STATE-001 | src/services/edSessionAdapter.ts | 111 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-408 | EFFECT | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 142 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-409 | EFFECT | BR-ED-DATA-011 | src/services/edSessionAdapter.ts | 167 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-399 | QUERY | BR-ED-DATA-011 | src/services/edSessionAdapter.ts | 180 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-400 | QUERY | BR-ED-DATA-011 | src/services/edSessionAdapter.ts | 193 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-401 | QUERY | BR-ED-DATA-011 | src/services/edSessionAdapter.ts | 206 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-402 | QUERY | BR-ED-DATA-011 | src/services/edSessionAdapter.ts | 225 | - |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-403 | QUERY | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 244 | - |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-404 | QUERY | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 258 | - |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-410 | EFFECT | BR-ED-STATE-003 | src/services/edSessionAdapter.ts | 278 | - |
| UTIL-ED-ED-EDIT-306 | UTIL | [] | src/services/edShapeModel.ts | 50 | - |
| UTIL-ED-ED-EDIT-307 | UTIL | [] | src/services/edShapeModel.ts | 62 | - |
| UTIL-ED-ED-EDIT-308 | UTIL | [] | src/services/edShapeModel.ts | 77 | - |
| UTIL-ED-ED-EDIT-309 | UTIL | [] | src/services/edShapeModel.ts | 98 | - |
| UTIL-ED-ED-EDIT-310 | UTIL | [] | src/services/edShapeModel.ts | 127 | - |
| UTIL-ED-ED-EDIT-311 | UTIL | [] | src/services/edShapeModel.ts | 151 | - |
| UTIL-ED-ED-EDIT-302 | UTIL | [] | src/services/edStyleOps.ts | 196 | - |
| UTIL-ED-ED-EDIT-303 | UTIL | [] | src/services/edStyleOps.ts | 241 | - |
| UTIL-ED-ED-EDIT-304 | UTIL | [] | src/services/edStyleOps.ts | 274 | - |
| UTIL-ED-ED-EDIT-305 | UTIL | [] | src/services/edStyleOps.ts | 300 | - |
| BR-ED-DATA-005-RB-ED-ED-EDIT-008 | RB | BR-ED-DATA-005 term_ref: TERM-ED-006, TERM-ED-004 | src/services/edStyleOps.ts | 334 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-427 | QUERY | BR-ED-DATA-005 | src/services/edStyleOps.ts | 401 | - |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-463 | EFFECT | BR-ED-DATA-005 | src/services/edStyleOps.ts | 418 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-407 | QUERY | BR-ED-DATA-007 | src/services/edTableActions.ts | 59 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-415 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 113 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-416 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 133 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-417 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 155 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-418 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 176 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-408 | QUERY | BR-ED-DATA-007 | src/services/edTableActions.ts | 225 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-419 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 246 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-420 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 285 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-421 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 318 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-409 | QUERY | BR-ED-DATA-007 | src/services/edTableActions.ts | 386 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-422 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 432 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-423 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 634 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-410 | QUERY | BR-ED-DATA-007 | src/services/edTableActions.ts | 658 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-424 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 680 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-411 | QUERY | BR-ED-DATA-007 | src/services/edTableActions.ts | 729 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-425 | EFFECT | BR-ED-DATA-007 | src/services/edTableActions.ts | 776 | - |
| UTIL-ED-ED-EDIT-366 | UTIL | [] | src/services/edTableCommands.ts | 12 | - |
| UTIL-ED-ED-EDIT-367 | UTIL | [] | src/services/edTableCommands.ts | 32 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-510 | EFFECT | BR-ED-DATA-007 | src/services/edTableCommands.ts | 51 | - |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-511 | EFFECT | BR-ED-DATA-007 | src/services/edTableCommands.ts | 65 | - |
| UTIL-ED-ED-EDIT-318 | UTIL | [] | src/services/edTableOps.ts | 85 | - |
| UTIL-ED-ED-EDIT-319 | UTIL | [] | src/services/edTableOps.ts | 130 | - |
| UTIL-ED-ED-EDIT-320 | UTIL | [] | src/services/edTableOps.ts | 246 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-429 | QUERY | BR-ED-DATA-007 | src/services/edTableOps.ts | 265 | - |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-430 | QUERY | BR-ED-DATA-007 | src/services/edTableOps.ts | 279 | - |
| BR-ED-DATA-007-RB-ED-ED-EDIT-018 | RB | BR-ED-DATA-007 term_ref: TERM-ED-007, TERM-DOC-005 | src/services/edTableOps.ts | 457 | DE-DIFF |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-014 | EFFECT | BR-ED-DATA-007 term_ref: TERM-ED-007, TERM-DOC-005 | src/services/edTableOps.ts | 505 | DE-DIFF |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-470 | EFFECT | BR-ED-DATA-007 | src/services/edTableOps.ts | 546 | - |
| UTIL-ED-ED-EDIT-321 | UTIL | [] | src/services/edTableOps.ts | 565 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146 | EFFECT | BR-CORE-STATE-001, BR-ED-DATA-001 term_ref: TERM-ED-019, TERM-ED-021, TERM-ED-022 | src/services/edUdeBridge.ts | 43 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-387 | QUERY | BR-CORE-STATE-001 | src/services/edUdeBridge.ts | 67 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-471 | EFFECT | BR-CORE-STATE-001 | src/services/edUdeBridge.ts | 88 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-431 | QUERY | BR-ED-DATA-005 | src/services/edUdeBridge.ts | 119 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-432 | QUERY | BR-ED-DATA-005 | src/services/edUdeBridge.ts | 132 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-433 | QUERY | BR-ED-DATA-005 | src/services/edUdeBridge.ts | 145 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-436 | QUERY | BR-ED-DATA-003 | src/services/edUdeBridge.ts | 159 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-434 | QUERY | BR-ED-DATA-005 | src/services/edUdeBridge.ts | 216 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-435 | QUERY | BR-ED-DATA-005 | src/services/edUdeBridge.ts | 234 | - |
| BR-ED-DATA-003-API-ED-ED-EDIT-360 | API | BR-ED-DATA-003 | src/services/edUdeBridge.ts | 260 | - |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-437 | QUERY | BR-ED-DATA-001 | src/services/edUdeBridge.ts | 597 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-450 | QUERY | BR-ED-DATA-003 | src/services/edVisualRender.ts | 167 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-497 | EFFECT | BR-ED-DATA-003 | src/services/edVisualRender.ts | 181 | - |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-451 | QUERY | BR-ED-DATA-003 | src/services/edVisualRender.ts | 196 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-498 | EFFECT | BR-ED-DATA-003 | src/services/edVisualRender.ts | 212 | - |
| UTIL-ED-ED-EDIT-343 | UTIL | [] | src/services/edVisualRender.ts | 247 | - |
| BR-ED-DATA-003-API-ED-ED-EDIT-364 | API | BR-ED-DATA-003 | src/services/edVisualRender.ts | 356 | - |
| BR-ED-DATA-003-API-ED-ED-EDIT-367 | API | BR-ED-DATA-003 | src/services/fontService.ts | 22 | - |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-525 | EFFECT | BR-ED-DATA-003 | src/services/fontService.ts | 38 | - |
| UTIL-ED-ED-EDIT-326 | UTIL | [] | src/services/pinyinHelper.ts | 42 | - |
| UTIL-ED-ED-EDIT-327 | UTIL | [] | src/services/pinyinHelper.ts | 68 | - |
| UTIL-ED-ED-EDIT-328 | UTIL | [] | src/services/pinyinHelper.ts | 109 | - |
| UTIL-ED-ED-EDIT-329 | UTIL | [] | src/services/pinyinHelper.ts | 124 | - |
| UTIL-ED-ED-EDIT-330 | UTIL | [] | src/services/pinyinHelper.ts | 143 | - |
| UTIL-ED-ED-EDIT-405 | UTIL | [] | src/services/xlsxService.ts | 247 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-301 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 383 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-385 | QUERY | BR-ED-DATA-011 | src/services/xlsxService.ts | 406 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-323 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 432 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-335 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 458 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-333 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 483 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-334 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 501 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-324 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 523 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-386 | QUERY | BR-ED-DATA-011 | src/services/xlsxService.ts | 536 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-302 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 556 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-336 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 573 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-337 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 585 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-303 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 597 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-338 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 612 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-304 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 651 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-339 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 677 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-305 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 701 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-308 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 722 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-340 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 749 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-309 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 765 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-341 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 783 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-342 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 795 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-343 | API | BR-ED-DATA-011 | src/services/xlsxService.ts | 811 | - |
| UTIL-ED-ED-EDIT-087 | UTIL | [] | src/services/xlsxService.ts | 871 | - |
| UTIL-ED-ED-EDIT-088 | UTIL | [] | src/services/xlsxService.ts | 891 | - |
| UTIL-ED-ED-EDIT-094 | UTIL | [] | src/services/xlsxService.ts | 904 | - |
| UTIL-ED-ED-EDIT-406 | UTIL | [] | src/services/xlsxService.ts | 940 | - |
| UTIL-ED-ED-EDIT-269 | UTIL | [] | src/sheet/export/SheetVisualExport.ts | 38 | - |
| UTIL-ED-ED-EDIT-270 | UTIL | [] | src/sheet/export/SheetVisualExport.ts | 63 | - |
| BR-ED-DATA-018-QUERY-ED-ED-EDIT-449 | QUERY | BR-ED-DATA-018 | src/sheet/export/SheetVisualExport.ts | 188 | - |
| UTIL-ED-ED-EDIT-271 | UTIL | [] | src/sheet/export/SheetVisualExport.ts | 202 | - |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-494 | EFFECT | BR-ED-DATA-018 | src/sheet/export/SheetVisualExport.ts | 218 | - |
| UTIL-ED-ED-EDIT-276 | UTIL | [] | src/sheet/interaction/AssistTableParse.ts | 22 | - |
| UTIL-ED-ED-EDIT-277 | UTIL | [] | src/sheet/interaction/AssistTableParse.ts | 70 | - |
| UTIL-ED-ED-EDIT-134 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 37 | - |
| UTIL-ED-ED-EDIT-135 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 95 | - |
| UTIL-ED-ED-EDIT-136 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 149 | - |
| UTIL-ED-ED-EDIT-137 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 183 | - |
| UTIL-ED-ED-EDIT-138 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 213 | - |
| UTIL-ED-ED-EDIT-139 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 265 | - |
| UTIL-ED-ED-EDIT-140 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 305 | - |
| UTIL-ED-ED-EDIT-141 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 338 | - |
| UTIL-ED-ED-EDIT-142 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 360 | - |
| UTIL-ED-ED-EDIT-143 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 396 | - |
| UTIL-ED-ED-EDIT-144 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 441 | - |
| UTIL-ED-ED-EDIT-145 | UTIL | [] | src/sheet/interaction/SheetDataOps.ts | 465 | - |
| UTIL-ED-ED-EDIT-095 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 17 | - |
| UTIL-ED-ED-EDIT-096 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 38 | - |
| UTIL-ED-ED-EDIT-114 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 58 | - |
| UTIL-ED-ED-EDIT-115 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 86 | - |
| UTIL-ED-ED-EDIT-099 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 184 | - |
| UTIL-ED-ED-EDIT-100 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 204 | - |
| UTIL-ED-ED-EDIT-116 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 234 | - |
| UTIL-ED-ED-EDIT-117 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 303 | - |
| UTIL-ED-ED-EDIT-118 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 343 | - |
| UTIL-ED-ED-EDIT-119 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 452 | - |
| UTIL-ED-ED-EDIT-120 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 493 | - |
| UTIL-ED-ED-EDIT-121 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 525 | - |
| UTIL-ED-ED-EDIT-122 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 589 | - |
| UTIL-ED-ED-EDIT-123 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 614 | - |
| UTIL-ED-ED-EDIT-109 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 629 | - |
| UTIL-ED-ED-EDIT-124 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 652 | - |
| UTIL-ED-ED-EDIT-125 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 681 | - |
| UTIL-ED-ED-EDIT-126 | UTIL | [] | src/sheet/interaction/SheetInteractionUtils.ts | 708 | - |
| UTIL-ED-ED-EDIT-280 | UTIL | [] | src/sheet/interaction/XlsxProposalSummary.ts | 47 | - |
| UTIL-ED-ED-EDIT-278 | UTIL | [] | src/sheet/model/ConditionalFormatting.ts | 51 | - |
| UTIL-ED-ED-EDIT-279 | UTIL | [] | src/sheet/model/ConditionalFormatting.ts | 113 | - |
| BR-ED-DATA-018-RB-ED-ED-EDIT-362 | RB | BR-ED-DATA-018 | src/sheet/model/LayoutIndex.ts | 31 | - |
| UTIL-ED-ED-EDIT-272 | UTIL | [] | src/sheet/model/NumFmtEngine.ts | 27 | - |
| UTIL-ED-ED-EDIT-273 | UTIL | [] | src/sheet/model/NumFmtEngine.ts | 148 | - |
| UTIL-ED-ED-EDIT-274 | UTIL | [] | src/sheet/model/NumFmtEngine.ts | 655 | - |
| UTIL-ED-ED-EDIT-275 | UTIL | [] | src/sheet/model/TileCache.ts | 9 | - |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-493 | EFFECT | BR-ED-DATA-018 | src/sheet/model/TileCache.ts | 34 | - |
| BR-ED-DATA-018-RB-ED-ED-EDIT-361 | RB | BR-ED-DATA-018 | src/sheet/model/TileCache.ts | 58 | - |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-495 | EFFECT | BR-ED-DATA-018 | src/sheet/renderer/GridCanvasRenderer.ts | 136 | - |
| UTIL-ED-ED-EDIT-371 | UTIL | [] | src/store/edStore.ts | 30 | - |
| UTIL-ED-ED-EDIT-372 | UTIL | [] | src/store/edStore.ts | 142 | - |
| UTIL-ED-ED-EDIT-373 | UTIL | [] | src/store/edStore.ts | 160 | - |
| BR-ED-STATE-001-RB-ED-ED-EDIT-002 | RB | BR-ED-STATE-001 | src/store/edStore.ts | 328 | - |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-370 | RB | BR-CORE-STATE-001 | src/store/edStore.ts | 742 | - |
| UTIL-ED-ED-EDIT-146 | UTIL | [] | src/store/edViewPrefsStore.ts | 50 | - |
| UTIL-ED-ED-EDIT-147 | UTIL | [] | src/store/edViewPrefsStore.ts | 70 | - |
| UTIL-ED-ED-EDIT-148 | UTIL | [] | src/store/edViewPrefsStore.ts | 84 | - |
| UTIL-ED-ED-EDIT-149 | UTIL | [] | src/store/edViewPrefsStore.ts | 110 | - |
| UTIL-ED-ED-EDIT-150 | UTIL | [] | src/store/edViewPrefsStore.ts | 135 | - |
| UTIL-ED-ED-EDIT-151 | UTIL | [] | src/store/edViewPrefsStore.ts | 153 | - |
| UTIL-ED-ED-EDIT-152 | UTIL | [] | src/store/edViewPrefsStore.ts | 179 | - |
| BR-ED-DATA-012-IO-ED-ED-EDIT-120 | IO | BR-ED-DATA-012 | src/store/edViewPrefsStore.ts | 385 | - |
| BR-SYS-DATA-014-RB-ED-ED-EDIT-371 | RB | BR-SYS-DATA-014 | src/store/edViewPrefsStore.ts | 464 | - |
| BR-SYS-DATA-014-QUERY-ED-ED-EDIT-458 | QUERY | BR-SYS-DATA-014 | src/store/edViewPrefsStore.ts | 523 | - |
| BR-SYS-DATA-014-EFFECT-ED-ED-EDIT-512 | EFFECT | BR-SYS-DATA-014 | src/store/edViewPrefsStore.ts | 535 | - |
| BR-SYS-DATA-014-RB-ED-ED-EDIT-372 | RB | BR-SYS-DATA-014 | src/store/edViewPrefsStore.ts | 559 | - |
| UTIL-ED-ED-EDIT-391 | UTIL | [] | src/store/outlineStore.ts | 21 | - |
| UTIL-ED-ED-EDIT-392 | UTIL | [] | src/store/outlineStore.ts | 43 | - |
| BR-ED-DATA-004-RB-ED-ED-EDIT-380 | RB | BR-ED-DATA-004 | src/store/outlineStore.ts | 81 | - |
| BR-ED-DATA-003-RB-ED-ED-EDIT-409 | RB | BR-ED-DATA-003 | src/store/pptxNavStore.ts | 65 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-513 | EFFECT | BR-CORE-STATE-001 | src/store/sheetNavStore.ts | 44 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-514 | EFFECT | BR-CORE-STATE-001 | src/store/sheetNavStore.ts | 56 | - |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-515 | EFFECT | BR-CORE-STATE-001 | src/store/sheetNavStore.ts | 69 | - |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-459 | QUERY | BR-CORE-STATE-001 | src/store/sheetNavStore.ts | 85 | - |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-373 | RB | BR-CORE-STATE-001 | src/store/sheetNavStore.ts | 121 | - |
| UTIL-ED-ED-EDIT-262 | UTIL | [] | src/xlsxEngine/v2SessionStore.ts | 42 | - |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-130, BR-ED-DATA-003-DATA-ED-ED-EDIT-130 | DATA | BR-DOC-DATA-002, BR-ED-DATA-003 term_ref: TERM-DOC-007 | src/xlsxEngine/v2SessionStore.ts | 54 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-378 | QUERY | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 83 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-345 | API | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 98 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-451 | EFFECT | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 125 | - |
| BR-ED-DATA-011-API-ED-ED-EDIT-359 | API | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 149 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-452 | EFFECT | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 177 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-453 | EFFECT | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 191 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-421 | QUERY | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 207 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-422 | QUERY | BR-ED-DATA-011 | src/xlsxEngine/v2SessionStore.ts | 224 | - |
| UTIL-ED-ED-EDIT-263 | UTIL | [] | src/xlsxEngine/v2SessionStore.ts | 237 | - |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-009 | QUERY | BR-ED-DATA-005 term_ref: TERM-ED-006, TERM-ED-004 | src-tauri/src/ag/blocks.rs | 1218 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-345 | QUERY | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/base_read.rs | 24 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-346 | QUERY | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/base_read.rs | 50 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-302 | QUERY | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 15 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-321 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 515 | - |
| BR-ED-DATA-011-RB-ED-ED-EDIT-345 | RB | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 530 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-330 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 1349 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-331 | QUERY | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 1566 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-332 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/data_ops.rs | 2168 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/layout_structure.rs | 47 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-307 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/layout_structure.rs | 303 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-308 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/layout_structure.rs | 471 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-309 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/layout_structure.rs | 913 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-344 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/recalc.rs | 593 | - |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-322 | QUERY | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/recalc.rs | 908 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/session_core.rs | 14 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-305 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/session_core.rs | 203 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-303 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/tx_journal.rs | 14 | - |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-304 | EFFECT | BR-ED-DATA-011 | src-tauri/src/ed/xlsx_session/tx_journal.rs | 387 | - |

#### IPC-CALL

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-SYS-DATA-015-API-SYS-IPC-CALL-018 | API | BR-SYS-DATA-015 | src/offscreen/OffscreenRendererApp.tsx | 254 | - |
| BR-SYS-DATA-015-API-SYS-IPC-CALL-019 | API | BR-SYS-DATA-015 | src/offscreen/OffscreenRendererApp.tsx | 329 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-007 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 195 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-011 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 211 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-012 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 230 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-013 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 243 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-014 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 256 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-015 | API | BR-SYS-DATA-003 | src/services/agentFloatBridge.ts | 277 | - |
| BR-SYS-DATA-003-DATA-SYS-IPC-CALL-007 | DATA | BR-SYS-DATA-003 | src/services/binderEvents.ts | 2 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-006, BR-SYS-OBS-002-API-SYS-IPC-CALL-006 | API | BR-SYS-DATA-003, BR-SYS-OBS-002 | src/services/ipcClient.ts | 117 | - |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-018 | QUERY | BR-SYS-DATA-015 | src/services/layoutAuditProbe.ts | 109 | - |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-019 | QUERY | BR-SYS-DATA-015 | src/services/layoutAuditProbe.ts | 133 | - |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-020 | QUERY | BR-SYS-DATA-015 | src/services/layoutAuditProbe.ts | 238 | - |
| BR-SYS-OBS-002-EFFECT-WS-IPC-CALL-304 | EFFECT | BR-SYS-OBS-002 | src/services/workspaceService.ts | 225 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-008 | API | BR-SYS-DATA-003 | src-tauri/src/ipc/agent_float.rs | 657 | - |
| BR-SYS-OBS-002-DATA-SYS-IPC-CALL-002 | DATA | BR-SYS-OBS-002 | src-tauri/src/ipc/mod.rs | 20 | - |
| BR-SYS-STATE-002-DATA-SYS-IPC-CALL-003 | DATA | BR-SYS-STATE-002 | src-tauri/src/ipc/mod.rs | 82 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-001 | API | BR-SYS-DATA-003 | src-tauri/src/ipc/mod.rs | 383 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-005 | API | BR-SYS-DATA-003 | src-tauri/src/lib.rs | 3 | - |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-002 | API | BR-SYS-DATA-003 term_ref: TERM-WS-001 | src-tauri/src/lib.rs | 376 | - |
| BR-SYS-STATE-003-EFFECT-SYS-IPC-CALL-001 | EFFECT | BR-SYS-STATE-003 | src-tauri/src/sm_events.rs | 48 | - |

#### KB-RETRIEVE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-KB-DATA-002-QUERY-KB-KB-RETRIEVE-001 | QUERY | BR-KB-DATA-002 | src-tauri/src/kb/retrieve.rs | 201 | - |
| BR-KB-DATA-001-EFFECT-KB-KB-RETRIEVE-001 | EFFECT | BR-KB-DATA-001 | src-tauri/src/kb/store.rs | 141 | - |
| BR-KB-DATA-001-QUERY-KB-KB-RETRIEVE-002 | QUERY | BR-KB-DATA-001 | src-tauri/src/kb/store.rs | 234 | - |
| BR-KB-DATA-001-EFFECT-KB-KB-RETRIEVE-002 | EFFECT | BR-KB-DATA-001 | src-tauri/src/kb/store.rs | 256 | - |

#### PCG-AUDIT

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-PCG-VERIFY-001-RB-PCG-PCG-AUDIT-001, BR-PCG-VERIFY-002-RB-PCG-PCG-AUDIT-001 | RB | BR-PCG-VERIFY-001, BR-PCG-VERIFY-002 | scripts/audit_product_capability.mjs | 5 | - |

#### PCG-GENERATE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | BR-PCG-DATA-001, BR-PCG-STATE-001 | scripts/generate_function_ledger.mjs | 14 | - |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-004 | RB | BR-PCG-DATA-001, BR-PCG-STATE-001 | scripts/generate_function_tree.mjs | 22 | - |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | BR-PCG-DATA-001, BR-PCG-STATE-001 | scripts/generate_product_capability_atlas.mjs | 11 | - |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-003 | RB | BR-PCG-DATA-001, BR-PCG-STATE-001 | scripts/seed_function_audit.mjs | 28 | - |

#### PRV-VIEW

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| UTIL-PRV-PRV-VIEW-088 | UTIL | [] | src/components/prv/DocxPreview.tsx | 111 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-005, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-005 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/DocxPreview.tsx | 1322 | - |
| BR-PRV-DATA-002-QUERY-PRV-PRV-VIEW-001 | QUERY | BR-PRV-DATA-002 | src/components/prv/DocxPreview.tsx | 1389 | - |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-097 | RB | BR-PRV-DATA-002 | src/components/prv/DocxPreview.tsx | 1422 | - |
| BR-PRV-DATA-003-RB-PRV-PRV-VIEW-100 | RB | BR-PRV-DATA-003 | src/components/prv/EmbeddedComponentPreview.tsx | 23 | - |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-099 | RB | BR-PRV-DATA-002 | src/components/prv/PptxPreview.tsx | 80 | - |
| BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003 | GUARD | BR-PRV-DATA-001 | src/components/prv/PrvPanel.tsx | 223 | - |
| UTIL-PRV-PRV-VIEW-083 | UTIL | [] | src/components/prv/PrvToolbar.tsx | 40 | - |
| UTIL-PRV-PRV-VIEW-084 | UTIL | [] | src/components/prv/PrvToolbar.tsx | 53 | - |
| UTIL-PRV-PRV-VIEW-085 | UTIL | [] | src/components/prv/PrvToolbar.tsx | 66 | - |
| UTIL-PRV-PRV-VIEW-086 | UTIL | [] | src/components/prv/PrvToolbar.tsx | 79 | - |
| UTIL-PRV-PRV-VIEW-087 | UTIL | [] | src/components/prv/PrvToolbar.tsx | 110 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/PrvToolbar.tsx | 181 | - |
| UTIL-PRV-PRV-VIEW-089 | UTIL | [] | src/components/prv/TablePreview.tsx | 43 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-098 | RB | BR-PRV-DATA-001 | src/components/prv/TablePreview.tsx | 92 | - |
| UTIL-PRV-PRV-VIEW-074 | UTIL | [] | src/components/prv/chartDisplayRender.tsx | 36 | - |
| UTIL-PRV-PRV-VIEW-081 | UTIL | [] | src/components/prv/docxEngineBridge.ts | 94 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-040, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-040 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/docxEngineBridge.ts | 201 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-004 | EFFECT | BR-PRV-DATA-002 | src/components/prv/docxEngineBridge.ts | 342 | - |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-022 | API | BR-PRV-DATA-002 | src/components/prv/docxEngineBridge.ts | 358 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-095, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-095 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/docxParseOffThread.ts | 88 | - |
| UTIL-PRV-PRV-VIEW-039 | UTIL | [] | src/components/prv/pptx-parser/chart.ts | 264 | - |
| UTIL-PRV-PRV-VIEW-040 | UTIL | [] | src/components/prv/pptx-parser/chartex.ts | 58 | - |
| UTIL-PRV-PRV-VIEW-026 | UTIL | [] | src/components/prv/pptx-parser/color.ts | 14 | - |
| UTIL-PRV-PRV-VIEW-027 | UTIL | [] | src/components/prv/pptx-parser/color.ts | 243 | - |
| UTIL-PRV-PRV-VIEW-028 | UTIL | [] | src/components/prv/pptx-parser/color.ts | 325 | - |
| UTIL-PRV-PRV-VIEW-029 | UTIL | [] | src/components/prv/pptx-parser/color.ts | 360 | - |
| UTIL-PRV-PRV-VIEW-043 | UTIL | [] | src/components/prv/pptx-parser/dgm-hier.ts | 63 | - |
| UTIL-PRV-PRV-VIEW-044 | UTIL | [] | src/components/prv/pptx-parser/dgm-hier.ts | 155 | - |
| UTIL-PRV-PRV-VIEW-045 | UTIL | [] | src/components/prv/pptx-parser/embedded-fonts.ts | 29 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-007 | EFFECT | BR-PRV-DATA-002 | src/components/prv/pptx-parser/embedded-fonts.ts | 72 | - |
| UTIL-PRV-PRV-VIEW-046 | UTIL | [] | src/components/prv/pptx-parser/embedded-fonts.ts | 115 | - |
| UTIL-PRV-PRV-VIEW-030 | UTIL | [] | src/components/prv/pptx-parser/notes.ts | 42 | - |
| UTIL-PRV-PRV-VIEW-031 | UTIL | [] | src/components/prv/pptx-parser/notes.ts | 62 | - |
| BR-PRV-DATA-002-QUERY-PRV-PRV-VIEW-002 | QUERY | BR-PRV-DATA-002 | src/components/prv/pptx-parser/notes.ts | 88 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-005 | EFFECT | BR-PRV-DATA-002 | src/components/prv/pptx-parser/notes.ts | 138 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-006 | EFFECT | BR-PRV-DATA-002 | src/components/prv/pptx-parser/notes.ts | 181 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-043, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-043 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/pptx-parser/parse.ts | 171 | - |
| UTIL-PRV-PRV-VIEW-032 | UTIL | [] | src/components/prv/pptx-parser/parse.ts | 249 | - |
| UTIL-PRV-PRV-VIEW-033 | UTIL | [] | src/components/prv/pptx-parser/parse.ts | 946 | - |
| UTIL-PRV-PRV-VIEW-034 | UTIL | [] | src/components/prv/pptx-parser/parse.ts | 1562 | - |
| UTIL-PRV-PRV-VIEW-035 | UTIL | [] | src/components/prv/pptx-parser/parse.ts | 3680 | - |
| UTIL-PRV-PRV-VIEW-001 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 147 | - |
| UTIL-PRV-PRV-VIEW-002 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 309 | - |
| UTIL-PRV-PRV-VIEW-003 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 357 | - |
| UTIL-PRV-PRV-VIEW-004 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 374 | - |
| UTIL-PRV-PRV-VIEW-005 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 396 | - |
| UTIL-PRV-PRV-VIEW-006 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 486 | - |
| UTIL-PRV-PRV-VIEW-007 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 507 | - |
| UTIL-PRV-PRV-VIEW-008 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 542 | - |
| UTIL-PRV-PRV-VIEW-009 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 564 | - |
| UTIL-PRV-PRV-VIEW-010 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 599 | - |
| UTIL-PRV-PRV-VIEW-011 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 700 | - |
| UTIL-PRV-PRV-VIEW-012 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 742 | - |
| UTIL-PRV-PRV-VIEW-013 | UTIL | [] | src/components/prv/pptx-parser/placeholder.ts | 764 | - |
| UTIL-PRV-PRV-VIEW-041 | UTIL | [] | src/components/prv/pptx-parser/scan.ts | 48 | - |
| UTIL-PRV-PRV-VIEW-042 | UTIL | [] | src/components/prv/pptx-parser/table-grid.ts | 14 | - |
| UTIL-PRV-PRV-VIEW-036 | UTIL | [] | src/components/prv/pptx-parser/table-style.ts | 385 | - |
| UTIL-PRV-PRV-VIEW-037 | UTIL | [] | src/components/prv/pptx-parser/table-style.ts | 419 | - |
| UTIL-PRV-PRV-VIEW-038 | UTIL | [] | src/components/prv/pptx-parser/table-style.ts | 582 | - |
| UTIL-PRV-PRV-VIEW-014 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 102 | - |
| UTIL-PRV-PRV-VIEW-015 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 173 | - |
| UTIL-PRV-PRV-VIEW-016 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 212 | - |
| UTIL-PRV-PRV-VIEW-017 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 229 | - |
| UTIL-PRV-PRV-VIEW-018 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 271 | - |
| UTIL-PRV-PRV-VIEW-019 | UTIL | [] | src/components/prv/pptx-parser/theme.ts | 319 | - |
| UTIL-PRV-PRV-VIEW-049 | UTIL | [] | src/components/prv/pptx-parser/vendor/mtx/ctf.ts | 503 | - |
| UTIL-PRV-PRV-VIEW-050 | UTIL | [] | src/components/prv/pptx-parser/vendor/mtx/ctf.ts | 580 | - |
| UTIL-PRV-PRV-VIEW-051 | UTIL | [] | src/components/prv/pptx-parser/vendor/mtx/index.ts | 11 | - |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-103 | RB | BR-PRV-DATA-006 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 8 | - |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-104 | RB | BR-PRV-DATA-006 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 19 | - |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-105 | RB | BR-PRV-DATA-006 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 49 | - |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-106 | RB | BR-PRV-DATA-006 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 93 | - |
| UTIL-PRV-PRV-VIEW-047 | UTIL | [] | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 292 | - |
| UTIL-PRV-PRV-VIEW-048 | UTIL | [] | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 399 | - |
| UTIL-PRV-PRV-VIEW-020 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 13 | - |
| UTIL-PRV-PRV-VIEW-021 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 26 | - |
| UTIL-PRV-PRV-VIEW-022 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 53 | - |
| UTIL-PRV-PRV-VIEW-023 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 65 | - |
| UTIL-PRV-PRV-VIEW-024 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 83 | - |
| UTIL-PRV-PRV-VIEW-025 | UTIL | [] | src/components/prv/pptx-parser/xml-utils.ts | 99 | - |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-101 | RB | BR-PRV-DATA-002 | src/components/prv/pptx-parser/zip.ts | 53 | - |
| UTIL-PRV-PRV-VIEW-091 | UTIL | [] | src/components/prv/pptx-parser/zip.ts | 238 | - |
| UTIL-PRV-PRV-VIEW-092 | UTIL | [] | src/components/prv/pptx-parser/zip.ts | 258 | - |
| UTIL-PRV-PRV-VIEW-090 | UTIL | [] | src/components/prv/pptx-renderer/fontAliases.ts | 31 | - |
| UTIL-PRV-PRV-VIEW-062 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 27 | - |
| UTIL-PRV-PRV-VIEW-063 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 62 | - |
| UTIL-PRV-PRV-VIEW-064 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 83 | - |
| UTIL-PRV-PRV-VIEW-065 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 100 | - |
| UTIL-PRV-PRV-VIEW-066 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 123 | - |
| UTIL-PRV-PRV-VIEW-067 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 151 | - |
| UTIL-PRV-PRV-VIEW-068 | UTIL | [] | src/components/prv/pptx-renderer/svgFills.ts | 180 | - |
| UTIL-PRV-PRV-VIEW-069 | UTIL | [] | src/components/prv/pptxChartRenderer.tsx | 58 | - |
| UTIL-PRV-PRV-VIEW-070 | UTIL | [] | src/components/prv/pptxChartRenderer.tsx | 75 | - |
| UTIL-PRV-PRV-VIEW-071 | UTIL | [] | src/components/prv/pptxChartRenderer.tsx | 99 | - |
| UTIL-PRV-PRV-VIEW-072 | UTIL | [] | src/components/prv/pptxChartRenderer.tsx | 112 | - |
| UTIL-PRV-PRV-VIEW-073 | UTIL | [] | src/components/prv/pptxChartRenderer.tsx | 139 | - |
| UTIL-PRV-PRV-VIEW-080 | UTIL | [] | src/components/prv/pptxEngineBridge.ts | 53 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-041, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-041 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/components/prv/pptxEngineBridge.ts | 381 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-003 | EFFECT | BR-PRV-DATA-002 | src/components/prv/pptxEngineBridge.ts | 430 | - |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-020 | API | BR-PRV-DATA-002 | src/components/prv/pptxEngineBridge.ts | 475 | - |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-021 | API | BR-PRV-DATA-002 | src/components/prv/pptxEngineBridge.ts | 551 | - |
| UTIL-PRV-PRV-VIEW-075 | UTIL | [] | src/components/prv/pptxPresetShapes.ts | 1169 | - |
| UTIL-PRV-PRV-VIEW-076 | UTIL | [] | src/components/prv/pptxPresetShapes.ts | 1181 | - |
| UTIL-PRV-PRV-VIEW-077 | UTIL | [] | src/components/prv/pptxPresetShapes.ts | 1193 | - |
| UTIL-PRV-PRV-VIEW-078 | UTIL | [] | src/components/prv/pptxPresetShapes.ts | 1210 | - |
| UTIL-PRV-PRV-VIEW-052 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 34 | - |
| UTIL-PRV-PRV-VIEW-053 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 224 | - |
| UTIL-PRV-PRV-VIEW-054 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 236 | - |
| UTIL-PRV-PRV-VIEW-055 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 404 | - |
| UTIL-PRV-PRV-VIEW-056 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 439 | - |
| UTIL-PRV-PRV-VIEW-057 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 456 | - |
| UTIL-PRV-PRV-VIEW-058 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 504 | - |
| UTIL-PRV-PRV-VIEW-059 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 1612 | - |
| UTIL-PRV-PRV-VIEW-060 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 1680 | - |
| UTIL-PRV-PRV-VIEW-061 | UTIL | [] | src/components/prv/pptxSlideRenderer.tsx | 1712 | - |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-032 | IO | BR-PRV-DATA-002 | src/documentLayout/embeddedFonts.ts | 6 | - |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-001 | EFFECT | BR-PRV-DATA-002 | src/documentLayout/embeddedFonts.ts | 48 | - |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-031 | RB | BR-PRV-DATA-002 | src/documentLayout/previewAdapter.ts | 143 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-042, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-042 | RB | BR-PRV-DATA-001, BR-PRV-DATA-002 | src/docxEngine/parse.ts | 268 | - |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-017 | API | BR-PRV-DATA-002 | src/services/prvService.ts | 16 | - |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-024 | API | BR-SYS-DATA-012 | src/services/prvService.ts | 54 | - |
| UTIL-PRV-PRV-VIEW-079 | UTIL | [] | src/services/prvService.ts | 77 | - |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-025 | API | BR-SYS-DATA-012 | src/services/prvService.ts | 93 | - |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-026 | API | BR-SYS-DATA-012 | src/services/prvService.ts | 106 | - |
| BR-PRV-DATA-005-API-PRV-PRV-VIEW-018 | API | BR-PRV-DATA-005 | src/services/prvService.ts | 127 | - |
| BR-PRV-DATA-005-API-PRV-PRV-VIEW-014 | API | BR-PRV-DATA-005 | src/services/prvService.ts | 150 | - |
| BR-PRV-DATA-005-EFFECT-PRV-PRV-VIEW-002 | EFFECT | BR-PRV-DATA-005 | src/services/prvService.ts | 173 | - |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-015 | API | BR-PRV-DATA-002 | src/services/prvService.ts | 196 | - |
| BR-PRV-DATA-003-API-PRV-PRV-VIEW-016 | API | BR-PRV-DATA-003 | src/services/prvService.ts | 209 | - |
| BR-PRV-DATA-003-API-PRV-PRV-VIEW-019 | API | BR-PRV-DATA-003 | src/services/prvService.ts | 223 | - |
| BR-PRV-DATA-004-IO-PRV-PRV-VIEW-019 | IO | BR-PRV-DATA-004 | src/services/prvService.ts | 251 | - |
| BR-PRV-DATA-004-RB-PRV-PRV-VIEW-096 | RB | BR-PRV-DATA-004 | src/services/prvService.ts | 266 | - |
| UTIL-PRV-PRV-VIEW-082 | UTIL | [] | src/services/tableData.ts | 32 | - |
| BR-PRV-DATA-001-API-PRV-PRV-VIEW-023 | API | BR-PRV-DATA-001 | src/services/tableData.ts | 102 | - |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-102 | RB | BR-PRV-DATA-001 | src/store/docxPreviewNavStore.ts | 50 | - |
| BR-SYS-DATA-012-DATA-SYS-PRV-VIEW-001 | DATA | BR-SYS-DATA-012 | src/types/fileFormats.ts | 67 | ED-EDIT |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-007 | QUERY | BR-SYS-DATA-012 | src/types/fileFormats.ts | 330 | ED-EDIT |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-002 | QUERY | BR-SYS-DATA-012 | src/types/fileFormats.ts | 346 | ED-EDIT |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-003 | QUERY | BR-SYS-DATA-012 | src/types/fileFormats.ts | 360 | ED-EDIT |
| BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-004 | GUARD | BR-SYS-DATA-012 | src/types/fileFormats.ts | 373 | ED-EDIT |
| BR-SYS-DATA-012-RB-SYS-PRV-VIEW-005 | RB | BR-SYS-DATA-012 | src/types/fileFormats.ts | 387 | ED-EDIT |
| BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-006 | GUARD | BR-SYS-DATA-012 | src/types/fileFormats.ts | 411 | ED-EDIT |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-004 | IO | BR-PRV-DATA-002 | src-tauri/src/doc/table_preview.rs | 48 | - |
| BR-PRV-DATA-005-IO-PRV-PRV-VIEW-010 | IO | BR-PRV-DATA-005 | src-tauri/src/prv/epub.rs | 523 | - |
| BR-SYS-DATA-012-DATA-PRV-PRV-VIEW-007 | DATA | BR-SYS-DATA-012 | src-tauri/src/prv/mod.rs | 25 | - |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001 | IO | BR-PRV-DATA-002 | src-tauri/src/prv/mod.rs | 77 | - |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-002 | IO | BR-PRV-DATA-002 | src-tauri/src/prv/mod.rs | 108 | - |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-011 | RB | BR-PRV-DATA-005 | src-tauri/src/prv/mod.rs | 240 | - |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-012 | RB | BR-PRV-DATA-005 | src-tauri/src/prv/mod.rs | 276 | - |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-003 | IO | BR-PRV-DATA-002 | src-tauri/src/prv/mod.rs | 643 | - |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-013 | RB | BR-PRV-DATA-005 | src-tauri/src/prv/routes.rs | 163 | - |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-015 | IO | BR-PRV-DATA-003 | src-tauri/src/prv/routes.rs | 424 | - |
| BR-PRV-DATA-004-IO-PRV-PRV-VIEW-018 | IO | BR-PRV-DATA-004 | src-tauri/src/prv/routes.rs | 656 | - |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-017, BR-PRV-DATA-004-IO-PRV-PRV-VIEW-017 | IO | BR-PRV-DATA-003, BR-PRV-DATA-004 | src-tauri/src/prv/routes.rs | 696 | - |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-016 | IO | BR-PRV-DATA-003 | src-tauri/src/prv/routes.rs | 996 | - |

#### REF-INJECT

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-REF-DATA-004-DATA-AG-REF-INJECT-033 | DATA | BR-REF-DATA-004 term_ref: TERM-REF-004, TERM-REF-003 | src/components/ag/Composer.tsx | 95 | - |
| UTIL-REF-REF-INJECT-014 | UTIL | [] | src/services/agTurnProjector.ts | 25 | - |
| UTIL-REF-REF-INJECT-015 | UTIL | [] | src/services/agTurnProjector.ts | 42 | - |
| UTIL-REF-REF-INJECT-016 | UTIL | [] | src/services/agTurnProjector.ts | 54 | - |
| UTIL-REF-REF-INJECT-017 | UTIL | [] | src/services/agTurnProjector.ts | 100 | - |
| UTIL-REF-REF-INJECT-018 | UTIL | [] | src/services/agTurnProjector.ts | 131 | - |
| UTIL-REF-REF-INJECT-019 | UTIL | [] | src/services/agTurnProjector.ts | 145 | - |
| UTIL-REF-REF-INJECT-020 | UTIL | [] | src/services/agTurnProjector.ts | 157 | - |
| UTIL-REF-REF-INJECT-021 | UTIL | [] | src/services/agTurnProjector.ts | 178 | - |
| UTIL-REF-REF-INJECT-022 | UTIL | [] | src/services/agTurnProjector.ts | 203 | - |
| UTIL-REF-REF-INJECT-023 | UTIL | [] | src/services/agTurnProjector.ts | 302 | - |
| UTIL-REF-REF-INJECT-024 | UTIL | [] | src/services/agTurnProjector.ts | 329 | - |
| UTIL-REF-REF-INJECT-025 | UTIL | [] | src/services/agTurnProjector.ts | 352 | - |
| UTIL-REF-REF-INJECT-026 | UTIL | [] | src/services/agTurnProjector.ts | 365 | - |
| UTIL-REF-REF-INJECT-027 | UTIL | [] | src/services/agTurnProjector.ts | 390 | - |
| UTIL-REF-REF-INJECT-028 | UTIL | [] | src/services/agTurnProjector.ts | 421 | - |
| UTIL-REF-REF-INJECT-029 | UTIL | [] | src/services/agTurnProjector.ts | 452 | - |
| UTIL-REF-REF-INJECT-030 | UTIL | [] | src/services/agTurnProjector.ts | 477 | - |
| UTIL-REF-REF-INJECT-031 | UTIL | [] | src/services/agTurnProjector.ts | 493 | - |
| UTIL-REF-REF-INJECT-032 | UTIL | [] | src/services/agTurnProjector.ts | 575 | - |
| UTIL-REF-REF-INJECT-033 | UTIL | [] | src/services/agTurnProjector.ts | 601 | - |
| UTIL-REF-REF-INJECT-034 | UTIL | [] | src/services/agTurnProjector.ts | 622 | - |
| UTIL-REF-REF-INJECT-035 | UTIL | [] | src/services/agTurnProjector.ts | 697 | - |
| BR-AG-DATA-001-EFFECT-REF-REF-INJECT-013 | EFFECT | BR-AG-DATA-001 | src/services/agTurnProjector.ts | 723 | - |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-005 | DATA | BR-REF-DATA-003 term_ref: TERM-REF-003 | src/services/referenceDrag.ts | 2 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-010 | EFFECT | BR-REF-DATA-005 | src/services/referenceDrag.ts | 57 | - |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-004 | GUARD | BR-REF-DATA-003 term_ref: TERM-REF-003 | src/services/referenceDrag.ts | 118 | - |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-005 | GUARD | BR-REF-DATA-003 term_ref: TERM-REF-003 | src/services/referenceDrag.ts | 141 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-011 | EFFECT | BR-REF-DATA-005 | src/services/referenceDrag.ts | 191 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-012 | EFFECT | BR-REF-DATA-005 | src/services/referenceDrag.ts | 206 | - |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-006, BR-SYS-DATA-002-DATA-REF-REF-INJECT-006 | DATA | BR-REF-DATA-003, BR-SYS-DATA-002 term_ref: TERM-REF-003 | src/services/referencePayload.ts | 2 | - |
| UTIL-REF-REF-INJECT-001 | UTIL | [] | src/services/referencePayload.ts | 113 | - |
| UTIL-REF-REF-INJECT-002 | UTIL | [] | src/services/referencePayload.ts | 127 | - |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-006 | GUARD | BR-REF-DATA-003 term_ref: TERM-REF-003 | src/services/referencePayload.ts | 186 | - |
| UTIL-REF-REF-INJECT-003 | UTIL | [] | src/services/referencePayload.ts | 243 | - |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-007 | GUARD | BR-REF-DATA-003 term_ref: TERM-REF-003 | src/services/referencePayload.ts | 255 | - |
| UTIL-REF-REF-INJECT-004 | UTIL | [] | src/services/referencePayload.ts | 364 | - |
| UTIL-REF-REF-INJECT-005 | UTIL | [] | src/services/referencePayload.ts | 380 | - |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-004 | EFFECT | BR-REF-DATA-004 | src/services/referencePayload.ts | 399 | - |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-005 | EFFECT | BR-REF-DATA-004 | src/services/referencePayload.ts | 411 | - |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-006 | EFFECT | BR-REF-DATA-004 | src/services/referencePayload.ts | 423 | - |
| UTIL-REF-REF-INJECT-006 | UTIL | [] | src/services/referencePayload.ts | 439 | - |
| UTIL-REF-REF-INJECT-007 | UTIL | [] | src/services/referencePayload.ts | 469 | - |
| UTIL-REF-REF-INJECT-008 | UTIL | [] | src/services/referencePayload.ts | 486 | - |
| UTIL-REF-REF-INJECT-009 | UTIL | [] | src/services/referencePayload.ts | 509 | - |
| UTIL-REF-REF-INJECT-010 | UTIL | [] | src/services/referencePayload.ts | 553 | - |
| BR-REF-DATA-002-EFFECT-REF-REF-INJECT-007 | EFFECT | BR-REF-DATA-002 | src/services/referencePayload.ts | 584 | - |
| BR-REF-DATA-002-QUERY-REF-REF-INJECT-001 | QUERY | BR-REF-DATA-002 | src/services/referencePayload.ts | 597 | - |
| UTIL-REF-REF-INJECT-011 | UTIL | [] | src/services/referencePayload.ts | 615 | - |
| UTIL-REF-REF-INJECT-012 | UTIL | [] | src/services/referencePayload.ts | 634 | - |
| UTIL-REF-REF-INJECT-013 | UTIL | [] | src/services/referencePayload.ts | 654 | - |
| BR-REF-DATA-004-RB-REF-REF-INJECT-001 | RB | BR-REF-DATA-004 term_ref: TERM-REF-004, TERM-REF-003 | src/services/referencePayload.ts | 674 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-003 | EFFECT | BR-REF-DATA-005 term_ref: TERM-REF-006 | src/services/referencePayloadAttachments.ts | 2 | - |
| BR-REF-DATA-005-API-REF-REF-INJECT-007 | API | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 112 | - |
| BR-REF-DATA-005-API-REF-REF-INJECT-008 | API | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 146 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-008 | EFFECT | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 168 | - |
| BR-REF-DATA-005-QUERY-REF-REF-INJECT-002 | QUERY | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 190 | - |
| BR-REF-DATA-005-API-REF-REF-INJECT-009 | API | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 268 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-009 | EFFECT | BR-REF-DATA-005 | src/services/referencePayloadAttachments.ts | 301 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-001, BR-SYS-DATA-011-EFFECT-REF-REF-INJECT-001 | EFFECT | BR-REF-DATA-005, BR-SYS-DATA-011 term_ref: TERM-REF-006 | src-tauri/src/ag/attachments.rs | 213 | - |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-002 | EFFECT | BR-REF-DATA-005 term_ref: TERM-REF-006 | src-tauri/src/ag/attachments.rs | 400 | - |
| BR-REF-DATA-005-QUERY-REF-REF-INJECT-004 | QUERY | BR-REF-DATA-005 term_ref: TERM-REF-006 | src-tauri/src/ag/attachments.rs | 665 | - |
| BR-REF-DATA-005-API-REF-REF-INJECT-005 | API | BR-REF-DATA-005 term_ref: TERM-REF-006 | src-tauri/src/ag/screen_capture.rs | 389 | - |
| BR-REF-DATA-005-API-REF-REF-INJECT-006 | API | BR-REF-DATA-005 term_ref: TERM-REF-006 | src-tauri/src/ag/screen_capture.rs | 486 | - |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-003 | DATA | BR-REF-DATA-003 term_ref: TERM-REF-003 | src-tauri/src/reference/context.rs | 36 | - |
| BR-REF-VERIFY-001-GUARD-REF-REF-INJECT-002 | GUARD | BR-REF-VERIFY-001 term_ref: TERM-REF-003 | src-tauri/src/reference/context.rs | 71 | - |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-002, BR-REF-VERIFY-001-DATA-REF-REF-INJECT-002, BR-SYS-DATA-007-DATA-REF-REF-INJECT-002 | DATA | BR-REF-DATA-003, BR-REF-VERIFY-001, BR-SYS-DATA-007 term_ref: TERM-REF-003, TERM-REF-005 | src-tauri/src/reference/context.rs | 182 | - |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-004 | DATA | BR-REF-DATA-003 term_ref: TERM-REF-003 | src-tauri/src/reference/context.rs | 322 | - |
| BR-REF-VERIFY-001-GUARD-REF-REF-INJECT-001 | GUARD | BR-REF-VERIFY-001 | src-tauri/src/reference/inject.rs | 14 | - |
| BR-REF-DATA-002-DATA-REF-REF-INJECT-001 | DATA | BR-REF-DATA-002 | src-tauri/src/reference/inject.rs | 75 | - |
| BR-REF-DATA-001-GUARD-REF-REF-INJECT-003 | GUARD | BR-REF-DATA-001 | src-tauri/src/reference/resolve.rs | 34 | - |
| BR-REF-DATA-001-API-REF-REF-INJECT-001 | API | BR-REF-DATA-001 term_ref: TERM-REF-001 | src-tauri/src/reference/routes.rs | 75 | - |
| BR-REF-DATA-001-API-REF-REF-INJECT-002 | API | BR-REF-DATA-001 term_ref: TERM-REF-001 | src-tauri/src/reference/routes.rs | 112 | - |
| BR-REF-VERIFY-001-API-REF-REF-INJECT-003 | API | BR-REF-VERIFY-001 term_ref: TERM-REF-001 | src-tauri/src/reference/routes.rs | 159 | - |
| BR-REF-DATA-002-API-REF-REF-INJECT-004, BR-REF-VERIFY-001-API-REF-REF-INJECT-004 | API | BR-REF-DATA-002, BR-REF-VERIFY-001 term_ref: TERM-REF-002 | src-tauri/src/reference/routes.rs | 187 | - |
| BR-SYS-DATA-011-DATA-SYS-REF-INJECT-001 | DATA | BR-SYS-DATA-011 term_ref: TERM-REF-006, TERM-AG-031 | src-tauri/src/types/mod.rs | 841 | - |

#### SYS-ACTION-BUS

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| UTIL-SYS-SYS-ACTION-BUS-028 | UTIL | [] | src/components/settings/SettingsPlaceholders.tsx | 31 | - |
| UTIL-SYS-SYS-ACTION-BUS-029 | UTIL | [] | src/components/settings/SettingsPlaceholders.tsx | 64 | - |
| BR-SYS-OBS-003-EFFECT-SYS-SYS-ACTION-BUS-014 | EFFECT | BR-SYS-OBS-003 | src/services/binderEvents.ts | 33 | - |
| UTIL-SYS-SYS-ACTION-BUS-006 | UTIL | [] | src/services/ipcClient.ts | 63 | - |
| UTIL-SYS-SYS-ACTION-BUS-007 | UTIL | [] | src/services/ipcClient.ts | 77 | - |
| UTIL-SYS-SYS-ACTION-BUS-008 | UTIL | [] | src/services/ipcClient.ts | 93 | - |
| UTIL-SYS-SYS-ACTION-BUS-011 | UTIL | [] | src/services/pageGeometry.ts | 51 | - |
| BR-SYS-STATE-007-EFFECT-SYS-SYS-ACTION-BUS-040 | EFFECT | BR-SYS-STATE-007 | src/services/smListeners.ts | 20 | - |
| BR-SYS-STATE-007-EFFECT-SYS-SYS-ACTION-BUS-041 | EFFECT | BR-SYS-STATE-007 | src/services/smListeners.ts | 74 | - |
| UTIL-SYS-SYS-ACTION-BUS-012 | UTIL | [] | src/services/surfaceRenderContract.ts | 109 | - |
| UTIL-SYS-SYS-ACTION-BUS-013 | UTIL | [] | src/services/surfaceRenderContract.ts | 128 | - |
| UTIL-SYS-SYS-ACTION-BUS-014 | UTIL | [] | src/services/surfaces/docxSurface.ts | 175 | - |
| UTIL-SYS-SYS-ACTION-BUS-015 | UTIL | [] | src/services/surfaces/domPageNodesSurface.ts | 26 | - |
| UTIL-SYS-SYS-ACTION-BUS-001 | UTIL | [] | src/services/surfaces/domPrimitives.ts | 22 | - |
| UTIL-SYS-SYS-ACTION-BUS-002 | UTIL | [] | src/services/surfaces/domPrimitives.ts | 35 | - |
| UTIL-SYS-SYS-ACTION-BUS-003 | UTIL | [] | src/services/surfaces/domPrimitives.ts | 52 | - |
| UTIL-SYS-SYS-ACTION-BUS-004 | UTIL | [] | src/services/surfaces/domPrimitives.ts | 76 | - |
| UTIL-SYS-SYS-ACTION-BUS-005 | UTIL | [] | src/services/surfaces/domPrimitives.ts | 91 | - |
| UTIL-SYS-SYS-ACTION-BUS-016 | UTIL | [] | src/services/surfaces/flowSliceSurface.ts | 33 | - |
| UTIL-SYS-SYS-ACTION-BUS-017 | UTIL | [] | src/services/surfaces/htmlCanvasSurface.ts | 27 | - |
| UTIL-SYS-SYS-ACTION-BUS-018 | UTIL | [] | src/services/surfaces/xlsxSheetSurface.ts | 27 | - |
| BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-009 | API | BR-SYS-VERIFY-003 term_ref: TERM-SYS-004, TERM-SYS-006 | src/services/uiCommandRegistry.ts | 295 | - |
| UTIL-SYS-SYS-ACTION-BUS-009 | UTIL | [] | src/store/layoutStore.ts | 30 | - |
| UTIL-SYS-SYS-ACTION-BUS-010 | UTIL | [] | src/store/layoutStore.ts | 54 | - |
| UTIL-SYS-SYS-ACTION-BUS-023 | UTIL | [] | src/store/themeStore.ts | 52 | - |
| BR-SYS-VERIFY-003-GUARD-SYS-SYS-ACTION-BUS-003 | GUARD | BR-SYS-VERIFY-003 term_ref: TERM-SYS-005 | src-tauri/src/action_engine/handles.rs | 284 | - |
| BR-SYS-DATA-010-QUERY-SYS-SYS-ACTION-BUS-004 | QUERY | BR-SYS-DATA-010 term_ref: TERM-SYS-006 | src-tauri/src/action_engine/registry.rs | 163 | - |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-ACTION-BUS-005 | EFFECT | BR-SYS-VERIFY-003 term_ref: TERM-SYS-006 | src-tauri/src/action_engine/registry.rs | 298 | - |
| BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-006 | IO | BR-SYS-VERIFY-003 term_ref: TERM-SYS-006 | src-tauri/src/action_engine/router.rs | 37 | - |
| BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-007 | IO | BR-SYS-VERIFY-003 term_ref: TERM-SYS-003, TERM-SYS-006 | src-tauri/src/action_engine/router.rs | 142 | - |
| BR-SYS-DATA-010-DATA-SYS-SYS-ACTION-BUS-001 | DATA | BR-SYS-DATA-010 term_ref: TERM-SYS-005 | src-tauri/src/action_engine/spec.rs | 98 | - |
| BR-SYS-DATA-010-GUARD-SYS-SYS-ACTION-BUS-002 | GUARD | BR-SYS-DATA-010 term_ref: TERM-SYS-005 | src-tauri/src/action_engine/spec.rs | 251 | - |
| BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-008 | API | BR-SYS-VERIFY-003 term_ref: TERM-SYS-006 | src-tauri/src/lib.rs | 673 | - |

#### SYS-UI-BRIDGE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-016 | RB | BR-SYS-DATA-016 | src/components/settings/SettingsPlaceholders.tsx | 92 | - |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-018 | RB | BR-SYS-DATA-016 | src/components/settings/SettingsPlaceholders.tsx | 129 | - |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-019 | RB | BR-SYS-DATA-016 | src/components/settings/SettingsPlaceholders.tsx | 211 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-126 | RB | BR-SYS-DATA-017 | src/components/shell/CommandPalette.tsx | 69 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-101 | RB | BR-SYS-DATA-017 | src/components/shell/ShortcutHelpDialog.tsx | 27 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-024 | RB | BR-SYS-DATA-017 | src/components/shell/TabStrip.tsx | 29 | - |
| UTIL-SYS-SYS-UI-BRIDGE-027 | UTIL | [] | src/components/shell/UiSpotlightOverlay.tsx | 32 | - |
| BR-SYS-DATA-013-RB-SYS-SYS-UI-BRIDGE-010 | RB | BR-SYS-DATA-013 | src/components/shell/UiSpotlightOverlay.tsx | 55 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-025 | RB | BR-SYS-DATA-017 | src/components/shell/WorkspaceMenu.tsx | 29 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-102 | QUERY | BR-SYS-DATA-017 | src/components/ui/ContextMenu.tsx | 46 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-103 | RB | BR-SYS-DATA-017 | src/components/ui/ContextMenu.tsx | 521 | - |
| BR-SYS-STATE-011-QUERY-SYS-SYS-UI-BRIDGE-021 | QUERY | BR-SYS-STATE-011 | src/components/ui/focusTrap.ts | 48 | - |
| BR-SYS-STATE-011-EFFECT-SYS-SYS-UI-BRIDGE-042 | EFFECT | BR-SYS-STATE-011 | src/components/ui/focusTrap.ts | 118 | - |
| BR-SYS-STATE-011-RB-SYS-SYS-UI-BRIDGE-021 | RB | BR-SYS-STATE-011 | src/components/ui/focusTrap.ts | 168 | - |
| UTIL-SYS-SYS-UI-BRIDGE-024 | UTIL | [] | src/offscreen/OffscreenRendererApp.tsx | 84 | - |
| UTIL-SYS-SYS-UI-BRIDGE-025 | UTIL | [] | src/offscreen/OffscreenRendererApp.tsx | 148 | - |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-012 | EFFECT | BR-SYS-STATE-009 | src/offscreen/OffscreenRendererApp.tsx | 485 | - |
| BR-SYS-OBS-003-EFFECT-SYS-SYS-UI-BRIDGE-016 | EFFECT | BR-SYS-OBS-003 | src/services/binderEvents.ts | 52 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-104 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 134 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-105 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 149 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-106 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 181 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-107 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 198 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-108 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 212 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-109 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 226 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-110 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 244 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-111 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 262 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-112 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 300 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-113 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 334 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-114 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 355 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-115 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 419 | - |
| BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-116 | GUARD | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 456 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-117 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 468 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-118 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 499 | - |
| BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-119 | API | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 518 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-120 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 539 | - |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-121 | QUERY | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 580 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-122 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 704 | - |
| BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-123 | GUARD | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 773 | - |
| BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-124 | API | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 817 | - |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-125 | EFFECT | BR-SYS-DATA-017 | src/services/commandRegistry.ts | 843 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-006 | QUERY | BR-SYS-DATA-009 term_ref: TERM-AG-025 | src/services/layoutAuditProbe.ts | 279 | - |
| UTIL-SYS-SYS-UI-BRIDGE-026 | UTIL | [] | src/services/layoutAuditProbe.ts | 781 | - |
| UTIL-SYS-SYS-UI-BRIDGE-019 | UTIL | [] | src/services/surfaceRenderContract.ts | 152 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-017 | EFFECT | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 181 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-018 | EFFECT | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 196 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-011 | QUERY | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 210 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-007 | QUERY | BR-SYS-DATA-009 term_ref: TERM-AG-036 | src/services/surfaceRenderContract.ts | 222 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-008 | QUERY | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 241 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-009 | QUERY | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 261 | - |
| BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-006 | RB | BR-SYS-DATA-009 | src/services/surfaceRenderContract.ts | 282 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-039 | EFFECT | BR-SYS-DATA-009 | src/services/surfaces/index.ts | 22 | - |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007, BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-007 | API | BR-SYS-VERIFY-002, BR-SYS-STATE-009 term_ref: TERM-SYS-003 | src/services/uiAgentBridge.ts | 78 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-019 | EFFECT | BR-SYS-DATA-009 | src/services/uiAgentBridge.ts | 147 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-020 | EFFECT | BR-SYS-DATA-009 | src/services/uiAgentBridge.ts | 238 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-022 | EFFECT | BR-SYS-DATA-009 | src/services/uiAgentBridgeEmbodiment.ts | 26 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-021 | EFFECT | BR-SYS-DATA-009 | src/services/uiAgentBridgeUde.ts | 26 | - |
| UTIL-SYS-SYS-UI-BRIDGE-020 | UTIL | [] | src/services/uiAgentBridgeUde.ts | 556 | - |
| UTIL-SYS-SYS-UI-BRIDGE-021 | UTIL | [] | src/services/uiAgentBridgeUde.ts | 618 | - |
| BR-SYS-DATA-013-QUERY-SYS-SYS-UI-BRIDGE-015 | QUERY | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 110 | - |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-027 | EFFECT | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 122 | - |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-028 | EFFECT | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 135 | - |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-029 | EFFECT | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 160 | - |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-030 | EFFECT | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 178 | - |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-031 | EFFECT | BR-SYS-DATA-013 | src/services/uiCommandRegistry.ts | 224 | - |
| BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-014 | QUERY | BR-SYS-VERIFY-003 | src/services/uiCommandRegistry.ts | 265 | - |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-013 | EFFECT | BR-SYS-VERIFY-003 | src/services/uiCommandRegistry.ts | 316 | - |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-015 | EFFECT | BR-SYS-VERIFY-003 | src/services/uiCommandRegistry.ts | 334 | - |
| BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-010 | QUERY | BR-SYS-VERIFY-003 | src/services/uiCommandRegistry.ts | 354 | - |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-010 | API | BR-SYS-VERIFY-002 term_ref: TERM-SYS-004 | src/services/uiCommandRegistry.ts | 378 | - |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-034 | EFFECT | BR-SYS-STATE-010 | src/services/uiInteractionLock.ts | 93 | - |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-035 | EFFECT | BR-SYS-STATE-010 | src/services/uiInteractionLock.ts | 119 | - |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-036 | EFFECT | BR-SYS-STATE-010 | src/services/uiInteractionLock.ts | 150 | - |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-037 | EFFECT | BR-SYS-STATE-010 | src/services/uiInteractionLock.ts | 170 | - |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-038 | EFFECT | BR-SYS-STATE-010 | src/services/uiInteractionLock.ts | 184 | - |
| BR-SYS-VERIFY-002-GUARD-SYS-SYS-UI-BRIDGE-009 | GUARD | BR-SYS-VERIFY-002 term_ref: TERM-SYS-003 | src/services/uiInteractionLock.ts | 199 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-023 | EFFECT | BR-SYS-DATA-009 | src/services/uiSnapshot.ts | 156 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-024 | EFFECT | BR-SYS-DATA-009 | src/services/uiSnapshot.ts | 171 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-005 | QUERY | BR-SYS-DATA-009 term_ref: TERM-AG-024 | src/services/uiSnapshot.ts | 318 | - |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-025 | EFFECT | BR-SYS-DATA-009 | src/services/visualCapture.ts | 58 | - |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-012 | QUERY | BR-SYS-DATA-009 | src/services/visualCapture.ts | 84 | - |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008 | API | BR-SYS-VERIFY-002, BR-SYS-DATA-009 term_ref: TERM-AG-026 | src/services/visualCapture.ts | 345 | - |
| UTIL-SYS-SYS-UI-BRIDGE-022 | UTIL | [] | src/services/visualCapture.ts | 830 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-022 | RB | BR-SYS-DATA-017 | src/shell/App.tsx | 84 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-023 | RB | BR-SYS-DATA-017 | src/shell/FloatingAgentApp.tsx | 58 | - |
| BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-007 | RB | BR-SYS-DATA-009 | src/store/layoutStore.ts | 166 | - |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-026 | RB | BR-SYS-DATA-017 | src/store/tabsStore.ts | 204 | - |
| BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-016 | QUERY | BR-SYS-DATA-014 | src/store/themeStore.ts | 86 | - |
| BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-017 | QUERY | BR-SYS-DATA-014 | src/store/themeStore.ts | 98 | - |
| BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-032 | EFFECT | BR-SYS-DATA-014 | src/store/themeStore.ts | 110 | - |
| BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-033 | EFFECT | BR-SYS-DATA-014 | src/store/themeStore.ts | 130 | - |
| BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-008 | RB | BR-SYS-DATA-014 | src/store/themeStore.ts | 145 | - |
| BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-009 | RB | BR-SYS-DATA-014 | src/store/themeStore.ts | 157 | - |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-011 | EFFECT | BR-SYS-STATE-009 | src-tauri/src/ipc/offscreen_renderer.rs | 145 | - |
| BR-SYS-DATA-009-DATA-SYS-SYS-UI-BRIDGE-001 | DATA | BR-SYS-DATA-009 term_ref: TERM-SYS-003 | src-tauri/src/ipc/ui_bridge.rs | 57 | - |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-002 | EFFECT | BR-SYS-STATE-009 term_ref: TERM-SYS-003 | src-tauri/src/ipc/ui_bridge.rs | 138 | - |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-003 | EFFECT | BR-SYS-STATE-009 term_ref: TERM-SYS-003 | src-tauri/src/ipc/ui_bridge.rs | 180 | - |
| BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-004 | API | BR-SYS-STATE-009 term_ref: TERM-SYS-003 | src-tauri/src/ipc/ui_bridge.rs | 315 | - |

#### TPL-FLOW

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-TPL-DATA-001-EFFECT-TPL-TPL-FLOW-001 | EFFECT | BR-TPL-DATA-001 | src-tauri/src/tpl/template.rs | 43 | - |
| BR-TPL-DATA-001-QUERY-TPL-TPL-FLOW-001 | QUERY | BR-TPL-DATA-001 | src-tauri/src/tpl/template.rs | 71 | - |
| BR-TPL-DATA-001-EFFECT-TPL-TPL-FLOW-002 | EFFECT | BR-TPL-DATA-001 | src-tauri/src/tpl/template.rs | 91 | - |
| BR-TPL-STATE-001-RB-TPL-TPL-FLOW-001 | RB | BR-TPL-STATE-001 | src-tauri/src/tpl/workflow.rs | 49 | - |
| BR-TPL-STATE-001-EFFECT-TPL-TPL-FLOW-003 | EFFECT | BR-TPL-STATE-001 | src-tauri/src/tpl/workflow.rs | 109 | - |
| BR-TPL-STATE-001-QUERY-TPL-TPL-FLOW-002 | QUERY | BR-TPL-STATE-001 | src-tauri/src/tpl/workflow.rs | 138 | - |

#### WS-DIFF-APPLY

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-STATE-001-RB-WS-WS-DIFF-APPLY-001 | RB | BR-WS-STATE-001 | src-tauri/src/workspace/diff_apply.rs | 45 | - |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-001 | EFFECT | BR-WS-STATE-001 | src-tauri/src/workspace/diff_apply.rs | 76 | - |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-002 | EFFECT | BR-WS-STATE-001 | src-tauri/src/workspace/diff_apply.rs | 372 | - |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-003 | EFFECT | BR-WS-STATE-001 | src-tauri/src/workspace/diff_apply.rs | 445 | - |
| BR-WS-STATE-001-QUERY-WS-WS-DIFF-APPLY-001 | QUERY | BR-WS-STATE-001 | src-tauri/src/workspace/diff_apply.rs | 524 | - |

#### WS-FS

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-DATA-005-RB-WS-WS-FS-027 | RB | BR-WS-DATA-005 | src/components/ws/BookExportDialog.tsx | 20 | - |
| UTIL-WS-WS-FS-001 | UTIL | [] | src/components/ws/FileTree.tsx | 41 | - |
| UTIL-WS-WS-FS-002 | UTIL | [] | src/components/ws/FileTree.tsx | 84 | - |
| BR-WS-DATA-001-RB-WS-WS-FS-029 | RB | BR-WS-DATA-001 | src/components/ws/FileTree.tsx | 410 | - |
| BR-WS-DATA-001-RB-WS-WS-FS-030 | RB | BR-WS-DATA-001 | src/components/ws/FileTreeNode.tsx | 119 | - |
| BR-WS-STATE-010-RB-WS-WS-FS-032 | RB | BR-WS-STATE-010 | src/components/ws/WorkspaceRemoveDialog.tsx | 16 | - |
| BR-WS-STATE-010-EFFECT-WS-WS-FS-305 | EFFECT | BR-WS-STATE-010 | src/services/workspaceService.ts | 244 | - |
| BR-WS-STATE-010-API-WS-WS-FS-313 | API | BR-WS-STATE-010 | src/services/workspaceService.ts | 274 | - |
| BR-WS-STATE-010-API-WS-WS-FS-314 | API | BR-WS-STATE-010 | src/services/workspaceService.ts | 361 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-007 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 30 | - |
| BR-WS-DATA-001-API-WS-WS-FS-307 | API | BR-WS-DATA-001 | src/services/wsService.ts | 74 | - |
| BR-WS-DATA-001-API-WS-WS-FS-308 | API | BR-WS-DATA-001 | src/services/wsService.ts | 89 | - |
| BR-WS-DATA-001-API-WS-WS-FS-309 | API | BR-WS-DATA-001 | src/services/wsService.ts | 104 | - |
| BR-WS-DATA-001-API-WS-WS-FS-310 | API | BR-WS-DATA-001 | src/services/wsService.ts | 119 | - |
| BR-WS-DATA-001-API-WS-WS-FS-311 | API | BR-WS-DATA-001 | src/services/wsService.ts | 134 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-008 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 154 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-010 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 222 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-011 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 235 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-012 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 272 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-013 | QUERY | BR-WS-DATA-001 | src/services/wsService.ts | 293 | - |
| BR-WS-DATA-005-API-WS-WS-FS-025 | API | BR-WS-DATA-005 | src/services/wsServiceBook.ts | 21 | - |
| BR-WS-DATA-005-API-WS-WS-FS-026 | API | BR-WS-DATA-005 | src/services/wsServiceBook.ts | 35 | - |
| BR-WS-STATE-010-RB-WS-WS-FS-034 | RB | BR-WS-STATE-010 | src/store/workspaceShell.ts | 81 | - |
| BR-WS-DATA-001-RB-WS-WS-FS-033 | RB | BR-WS-DATA-001 | src/store/wsStore.ts | 65 | - |
| BR-WS-DATA-005-GUARD-WS-WS-FS-020 | GUARD | BR-WS-DATA-005 | src-tauri/src/workspace/book.rs | 51 | - |
| BR-WS-DATA-005-IO-WS-WS-FS-021 | IO | BR-WS-DATA-005 | src-tauri/src/workspace/book.rs | 118 | - |
| BR-WS-DATA-005-IO-WS-WS-FS-022 | IO | BR-WS-DATA-005 | src-tauri/src/workspace/book.rs | 143 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-001 | EFFECT | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/fileops.rs | 16 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-004 | EFFECT | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/fileops.rs | 43 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-002 | EFFECT | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/fileops.rs | 70 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-007 | EFFECT | BR-WS-DATA-001 | src-tauri/src/workspace/fileops.rs | 100 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-003 | EFFECT | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/fileops.rs | 134 | - |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-008 | EFFECT | BR-WS-DATA-001 | src-tauri/src/workspace/listing.rs | 154 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-002 | QUERY | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/listing.rs | 557 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-006 | QUERY | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/listing.rs | 986 | - |
| BR-WS-DATA-001-QUERY-WS-WS-FS-005 | QUERY | BR-WS-DATA-001 term_ref: TERM-WS-001 | src-tauri/src/workspace/listing.rs | 1107 | - |
| BR-WS-DATA-001-GUARD-WS-WS-FS-001 | GUARD | BR-WS-DATA-001 | src-tauri/src/workspace/mod.rs | 49 | - |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-009 | EFFECT | BR-WS-STATE-009 term_ref: TERM-WS-003, TERM-WS-006 | src-tauri/src/workspace/operation.rs | 440 | WS-TIMELINE |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-010 | EFFECT | BR-WS-STATE-009 term_ref: TERM-WS-003, TERM-WS-006 | src-tauri/src/workspace/operation.rs | 511 | WS-TIMELINE |
| BR-WS-DATA-005-IO-WS-WS-FS-023 | IO | BR-WS-DATA-005 | src-tauri/src/workspace/routes.rs | 802 | - |
| BR-WS-DATA-005-IO-WS-WS-FS-024 | IO | BR-WS-DATA-005 | src-tauri/src/workspace/routes.rs | 817 | - |
| BR-WS-OBS-001-RB-WS-WS-FS-001 | RB | BR-WS-OBS-001 | src-tauri/src/workspace/routes.rs | 1766 | - |

#### WS-OPERATION

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-STATE-003-RB-WS-WS-OPERATION-001, BR-WS-PERSIST-003-RB-WS-WS-OPERATION-001 | RB | BR-WS-STATE-003, BR-WS-PERSIST-003 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/operation.rs | 143 | - |
| BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-001 | EFFECT | BR-WS-DATA-003 term_ref: TERM-WS-004 | src-tauri/src/workspace/operation.rs | 176 | - |
| BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-002 | EFFECT | BR-WS-PERSIST-003 term_ref: TERM-WS-003 | src-tauri/src/workspace/operation.rs | 2332 | - |
| BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001 | API | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/operation.rs | 2801 | - |
| BR-WS-STATE-003-QUERY-WS-WS-OPERATION-006, BR-WS-DATA-003-QUERY-WS-WS-OPERATION-006 | QUERY | BR-WS-STATE-003, BR-WS-DATA-003 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/operation.rs | 2831 | - |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007 | EFFECT | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/operation.rs | 2958 | - |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002, BR-WS-PERSIST-003 term_ref: TERM-WS-003, TERM-WS-004, TERM-WS-006 | src-tauri/src/workspace/operation.rs | 3521 | - |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-008, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-008 | EFFECT | BR-WS-STATE-003, BR-WS-PERSIST-003 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/operation.rs | 3544 | AG-TURN |
| BR-WS-STATE-003-API-WS-WS-OPERATION-002, BR-WS-DATA-003-API-WS-WS-OPERATION-002, BR-WS-OBS-002-API-WS-WS-OPERATION-002 | API | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002 term_ref: TERM-WS-003, TERM-WS-004 | src-tauri/src/workspace/routes.rs | 2012 | - |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002 term_ref: TERM-WS-003, TERM-WS-007, TERM-ED-008, TERM-DE-003 | src-tauri/src/workspace/routes.rs | 2414 | DE-DIFF, ED-EDIT |

#### WS-SAVE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-306 | EFFECT | BR-WS-DATA-004 | src/services/workspaceService.ts | 72 | - |
| BR-WS-PERSIST-001-API-WS-WS-SAVE-306 | API | BR-WS-PERSIST-001 | src/services/wsService.ts | 46 | - |
| BR-WS-DATA-004-API-WS-WS-SAVE-301 | API | BR-WS-DATA-004 | src/services/xlsxService.ts | 346 | - |
| BR-WS-DATA-004-API-WS-WS-SAVE-302 | API | BR-WS-DATA-004 | src/services/xlsxService.ts | 363 | - |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-301 | EFFECT | BR-WS-DATA-004 | src-tauri/src/workspace/listing.rs | 235 | - |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-003, BR-WS-OBS-001-EFFECT-WS-WS-SAVE-003, BR-WS-DATA-001-EFFECT-WS-WS-SAVE-003 | EFFECT | BR-WS-PERSIST-001, BR-WS-OBS-001, BR-WS-DATA-001 | src-tauri/src/workspace/routes.rs | 856 | - |
| BR-WS-DATA-004-API-WS-WS-SAVE-304 | API | BR-WS-DATA-004 | src-tauri/src/workspace/routes.rs | 1833 | - |
| BR-WS-DATA-004-API-WS-WS-SAVE-305 | API | BR-WS-DATA-004 | src-tauri/src/workspace/routes.rs | 1879 | - |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-302 | EFFECT | BR-WS-DATA-004 | src-tauri/src/workspace/save.rs | 99 | - |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-303 | EFFECT | BR-WS-DATA-004 | src-tauri/src/workspace/save.rs | 158 | - |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-001 | EFFECT | BR-WS-PERSIST-001 | src-tauri/src/workspace/save.rs | 238 | - |
| BR-WS-PERSIST-001-RB-WS-WS-SAVE-002 | RB | BR-WS-PERSIST-001 | src-tauri/src/workspace/save.rs | 290 | - |

#### WS-TIMELINE

| codes | type | rules | 文件 | 行号 | consumer_chains |
| --- | --- | --- | --- | --- | --- |
| BR-WS-DATA-002-RB-WS-WS-TIMELINE-031 | RB | BR-WS-DATA-002 | src/components/ws/TimelinePanel.tsx | 89 | - |
| BR-WS-DATA-002-QUERY-WS-WS-TIMELINE-009 | QUERY | BR-WS-DATA-002 | src/services/wsService.ts | 203 | - |
| BR-WS-STATE-002-API-WS-WS-TIMELINE-312 | API | BR-WS-STATE-002 | src/services/wsService.ts | 259 | - |
| BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-003, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-003 | EFFECT | BR-WS-DATA-003, BR-WS-PERSIST-003 term_ref: TERM-WS-005, TERM-WS-006 | src-tauri/src/workspace/operation.rs | 379 | - |
| BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004 | EFFECT | BR-WS-STATE-009, BR-WS-DATA-003, BR-WS-PERSIST-003 term_ref: TERM-WS-005, TERM-WS-006 | src-tauri/src/workspace/operation.rs | 578 | - |
| BR-WS-DATA-002-EFFECT-WS-WS-TIMELINE-001 | EFFECT | BR-WS-DATA-002 | src-tauri/src/workspace/timeline.rs | 47 | - |
| BR-WS-DATA-002-QUERY-WS-WS-TIMELINE-001 | QUERY | BR-WS-DATA-002 | src-tauri/src/workspace/timeline.rs | 91 | - |
| BR-WS-DATA-002-EFFECT-WS-WS-TIMELINE-002 | EFFECT | BR-WS-DATA-002 | src-tauri/src/workspace/timeline.rs | 190 | - |
| BR-WS-STATE-002-QUERY-WS-WS-TIMELINE-002 | QUERY | BR-WS-STATE-002 | src-tauri/src/workspace/timeline.rs | 254 | - |
| BR-WS-STATE-002-RB-WS-WS-TIMELINE-001 | RB | BR-WS-STATE-002 | src-tauri/src/workspace/timeline.rs | 294 | - |

### 规则视图

#### BR-ACCT-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ACCT-DATA-001-API-ACCT-CLOUD-AUTH-001 | API | CLOUD-AUTH | src/services/acctService.ts | 42 |
| BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007, BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007 | EFFECT | CLOUD-AUTH | src-tauri/src/acct/commands.rs | 74 |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-001 | EFFECT | CLOUD-AUTH | src-tauri/src/acct/token.rs | 152 |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-002 | EFFECT | CLOUD-AUTH | src-tauri/src/acct/token.rs | 173 |
| BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-003 | EFFECT | CLOUD-AUTH | src-tauri/src/acct/token.rs | 195 |

#### BR-ACCT-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005, BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005 | RB | CLOUD-AUTH | src-tauri/src/acct/commands.rs | 32 |

#### BR-ACCT-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-006 | RB | CLOUD-AUTH | src/components/settings/AccountSettingsView.tsx | 44 |
| BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-005 | QUERY | CLOUD-AUTH | src/services/acctService.ts | 29 |
| BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-002 | API | CLOUD-AUTH | src/services/acctService.ts | 67 |
| BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-003 | API | CLOUD-AUTH | src/services/acctService.ts | 80 |
| BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-008 | EFFECT | CLOUD-AUTH | src/services/ipcClient.ts | 38 |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-007 | RB | CLOUD-AUTH | src/store/acctStore.ts | 237 |
| BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004 | QUERY | CLOUD-AUTH | src-tauri/src/acct/commands.rs | 19 |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005, BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005 | RB | CLOUD-AUTH | src-tauri/src/acct/commands.rs | 32 |
| BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007, BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007 | EFFECT | CLOUD-AUTH | src-tauri/src/acct/commands.rs | 74 |
| BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-001 | RB | CLOUD-AUTH | src-tauri/src/acct/session.rs | 24 |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-001 | GUARD | CLOUD-AUTH | src-tauri/src/acct/session.rs | 38 |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-002 | GUARD | CLOUD-AUTH | src-tauri/src/acct/session.rs | 52 |
| BR-ACCT-STATE-001-GUARD-ACCT-CLOUD-AUTH-003 | GUARD | CLOUD-AUTH | src-tauri/src/acct/session.rs | 70 |

#### BR-AG-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-EFFECT-REF-REF-INJECT-013 | EFFECT | REF-INJECT | src/services/agTurnProjector.ts | 723 |
| BR-AG-DATA-001-GUARD-AG-AG-TOOL-044, BR-AG-DATA-008-GUARD-AG-AG-TOOL-044 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/blocks.rs | 238 |
| BR-AG-DATA-001-QUERY-AG-AG-TOOL-011, BR-ED-DATA-003-QUERY-AG-AG-TOOL-011 | QUERY | AG-TOOL | src-tauri/src/ag/blocks.rs | 373 |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-010, BR-DOC-DATA-003-QUERY-AG-AG-TURN-010 | QUERY | AG-TURN | src-tauri/src/ag/blocks.rs | 671 |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | AG-TURN, AST-MEMORY | src-tauri/src/ag/memory_assembly.rs | 301 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-029 | QUERY | AG-TURN | src-tauri/src/ag/reference_runtime.rs | 330 |
| BR-AG-STATE-002-QUERY-AG-AG-TOOL-012, BR-AG-DATA-001-QUERY-AG-AG-TOOL-012, BR-WS-DATA-001-QUERY-AG-AG-TOOL-012 | QUERY | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 630 |

#### BR-AG-DATA-001 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-006, BR-AG-DATA-001-EFFECT-AG-AG-TURN-006 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src/services/agService.ts | 982 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-032, BR-AG-DATA-001-EFFECT-AG-AG-TURN-032 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 176 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-005, BR-AG-DATA-001-GUARD-AG-AG-TURN-005 | GUARD | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 235 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-006, BR-AG-DATA-001-GUARD-AG-AG-TURN-006 | GUARD | AG-TURN, ED-EDIT | src-tauri/src/ag/task.rs | 353 |
| BR-SYS-STATE-008-API-AG-AG-TURN-003, BR-AG-DATA-001-API-AG-AG-TURN-003 | API | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/turn_control.rs | 857 |

#### BR-AG-DATA-001 term_ref: TERM-DOC-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-EFFECT-AG-AG-TURN-005 | EFFECT | AG-TURN | src/services/agContextCollector.ts | 662 |

#### BR-AG-DATA-001 term_ref: TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-RB-AG-AG-TURN-017 | RB | AG-TURN | src-tauri/src/ag/reference_runtime.rs | 170 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-030 | DATA | AG-TURN | src-tauri/src/ag/turn_reference.rs | 63 |

#### BR-AG-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-DATA-AG-AG-ASSIST-011 | DATA | AG-ASSIST | src-tauri/src/ag/assist_prompt.rs | 48 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-055, BR-AG-DATA-005-DATA-AG-AG-TURN-055 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 257 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-016 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 499 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031 | DATA | AG-TURN | src-tauri/src/ag/turn_prompt.rs | 171 |

#### BR-AG-DATA-002 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-RB-AG-AG-TURN-092 | RB | AG-TURN | src-tauri/src/ag/compaction.rs | 47 |
| BR-AG-DATA-002-RB-AG-AG-TURN-102 | RB | AG-TURN | src-tauri/src/ag/prompt_packs.rs | 21 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-120 | DATA | AG-TURN | src-tauri/src/ag/skill_registry.rs | 270 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-091 | DATA | AG-TURN | src-tauri/src/ag/token_meter.rs | 12 |
| BR-ENT-VERIFY-001-GUARD-AG-AG-TURN-101, BR-AG-DATA-002-GUARD-AG-AG-TURN-101 | GUARD | AG-TURN | src-tauri/src/ag/turn_loop_budget.rs | 445 |

#### BR-AG-DATA-002 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-320, BR-AG-DATA-002-QUERY-AG-AG-TOOL-320 | QUERY | AG-TOOL | src-tauri/src/ag/skill_registry.rs | 351 |

#### BR-AG-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-RB-AG-AG-TOOL-016, BR-ED-DATA-001-RB-AG-AG-TOOL-016, BR-DE-DATA-001-RB-AG-AG-TOOL-016 | RB | AG-TOOL | src-tauri/src/ag/block_ops.rs | 501 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-047, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-047 | EFFECT | AG-TOOL, DE-DIFF | src-tauri/src/ag/edit_runtime.rs | 17 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-001-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-002-EFFECT-AG-AG-TOOL-017 | EFFECT | AG-TOOL, DE-DIFF, ED-EDIT | src-tauri/src/ag/edit_runtime.rs | 72 |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-002, BR-SYS-PERSIST-001-EFFECT-AG-AG-TARGETSET-002 | EFFECT | AG-TURN, AG-TOOL, DATA-MIGRATE | src-tauri/src/ag/target_set.rs | 224 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-AG-DATA-003-GUARD-AG-AG-TOOL-033, BR-AG-STATE-002-GUARD-AG-AG-TOOL-033 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 1402 |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-036, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-036 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 522 |

#### BR-AG-DATA-003 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-102 | QUERY | AG-TOOL | src-tauri/src/ag/doc_review_tools.rs | 96 |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-103 | QUERY | AG-TOOL | src-tauri/src/ag/doc_review_tools.rs | 313 |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-115 | QUERY | AG-TOOL | src-tauri/src/ag/interaction_tools.rs | 213 |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-097 | QUERY | AG-TOOL | src-tauri/src/ag/tool_platform.rs | 177 |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-110 | QUERY | AG-TOOL | src-tauri/src/ag/vision_tools.rs | 247 |

#### BR-AG-DATA-003 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1281 |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1356 |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-037 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 16 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-103, BR-AG-DATA-003-EFFECT-AG-AG-TURN-103 | EFFECT | AG-TURN | src-tauri/src/ag/task_runtime.rs | 80 |

#### BR-AG-DATA-003 term_ref: TERM-AG-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-003 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 267 |
| BR-AG-DATA-003-GUARD-AG-AG-TARGETSET-003 | GUARD | AG-TOOL, DE-DIFF | src-tauri/src/ag/target_set.rs | 359 |
| BR-AG-DATA-003-GUARD-DE-DE-DIFF-004 | GUARD | DE-DIFF | src-tauri/src/de/generate.rs | 61 |

#### BR-AG-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-004-DATA-AG-AG-TURN-046, BR-AG-STATE-001-DATA-AG-AG-TURN-046 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 63 |
| BR-AG-DATA-004-DATA-AG-AG-TOOL-061 | DATA | AG-TOOL, AG-TURN | src-tauri/src/ag/model_output.rs | 381 |
| BR-AG-DATA-004-GUARD-AG-AG-TURN-047, BR-AG-STATE-001-GUARD-AG-AG-TURN-047 | GUARD | AG-TURN | src-tauri/src/ag/model_output.rs | 1100 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |
| BR-AG-DATA-004-QUERY-AG-AG-TURN-052, BR-SYS-STATE-008-QUERY-AG-AG-TURN-052 | QUERY | AG-TURN, WS-OPERATION | src-tauri/src/ag/task.rs | 1526 |
| BR-AG-DATA-004-DATA-AG-AG-TURN-062 | DATA | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 138 |

#### BR-AG-DATA-004 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-004-GUARD-AG-AG-TURN-049 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 515 |

#### BR-AG-DATA-004 term_ref: TERM-AG-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-004-DATA-AG-AG-TURN-005 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 723 |

#### BR-AG-DATA-004 term_ref: TERM-AG-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_registry.rs | 211 |

#### BR-AG-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-005-DATA-AG-AG-TOOL-058 | DATA | AG-TOOL | src-tauri/src/ag/blocks.rs | 756 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-055, BR-AG-DATA-005-DATA-AG-AG-TURN-055 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 257 |
| BR-AG-DATA-005-DATA-AG-AG-TURN-004 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 592 |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | AG-TURN, AST-MEMORY | src-tauri/src/ag/memory_assembly.rs | 301 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |
| BR-AG-DATA-005-DATA-AG-AG-TOOL-059, BR-AG-OBS-001-DATA-AG-AG-TOOL-059 | DATA | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1038 |
| BR-AG-DATA-005-GUARD-AG-AG-TOOL-057, BR-AG-OBS-001-GUARD-AG-AG-TOOL-057 | GUARD | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1116 |
| BR-AG-DATA-005-IO-AG-AG-TURN-056, BR-AG-OBS-001-IO-AG-AG-TURN-056 | IO | AG-TURN | src-tauri/src/ag/turn_events.rs | 845 |

#### BR-AG-DATA-006 term_ref: TERM-AG-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-006-EFFECT-AG-AG-MODEL-CATALOG-006 | EFFECT | AG-MODEL-CATALOG | src/store/modelStore.ts | 440 |

#### BR-AG-DATA-007 term_ref: TERM-AG-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-007-QUERY-AG-AG-MODEL-CATALOG-013 | QUERY | AG-MODEL-CATALOG, AG-ASSIST, AG-TURN | src/store/modelStore.ts | 414 |

#### BR-AG-DATA-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-069 | QUERY | AG-TURN | src/services/agContextCollector.ts | 81 |
| BR-AG-DATA-008-DATA-AG-AG-TURN-041, BR-ED-DATA-008-DATA-AG-AG-TURN-041, BR-SYS-DATA-008-DATA-AG-AG-TURN-041 | DATA | AG-TURN | src/services/agContextCollector.ts | 134 |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-072 | QUERY | AG-TURN | src/services/agContextCollector.ts | 239 |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-073 | QUERY | AG-TURN | src/services/agContextCollector.ts | 421 |
| BR-AG-DATA-008-DATA-AG-AG-TURN-054, BR-SYS-DATA-008-DATA-AG-AG-TURN-054 | DATA | AG-TURN, AG-TOOL | src/services/agContextCollector.ts | 451 |
| BR-AG-DATA-008-QUERY-AG-AG-TURN-074 | QUERY | AG-TURN | src/services/agContextCollector.ts | 714 |
| BR-AG-OBS-001-DATA-AG-AG-TOOL-043, BR-AG-DATA-008-DATA-AG-AG-TOOL-043, BR-SYS-DATA-008-DATA-AG-AG-TOOL-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_exec.rs | 281 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031 | DATA | AG-TURN | src-tauri/src/ag/turn_prompt.rs | 171 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-053, BR-SYS-STATE-007-GUARD-AG-AG-TURN-053 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 91 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-042, BR-ED-DATA-008-GUARD-AG-AG-TURN-042, BR-SYS-DATA-008-GUARD-AG-AG-TURN-042 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 544 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-052, BR-SYS-DATA-008-GUARD-AG-AG-TURN-052 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 825 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-AG-DATA-008-EFFECT-AG-AG-TURN-073 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 1098 |

#### BR-AG-DATA-008 term_ref: TERM-AG-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |

#### BR-AG-DATA-008 term_ref: TERM-AG-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-GUARD-AG-AG-TOOL-044, BR-AG-DATA-008-GUARD-AG-AG-TOOL-044 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/blocks.rs | 238 |

#### BR-AG-DATA-008 term_ref: TERM-DE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024 | API | DE-DIFF, AG-TURN | src/diffCore/awareness.ts | 8 |

#### BR-AG-DATA-008 term_ref: TERM-DE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025 | API | DE-DIFF, AG-TURN | src/diffCore/udeSummary.ts | 4 |

#### BR-AG-DATA-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-058, BR-AG-DATA-009-GUARD-AG-AG-TOOL-058 | GUARD | AG-TOOL | src-tauri/src/ag/edit_support.rs | 100 |

#### BR-AG-DATA-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-010-GUARD-AG-AG-TOOL-061 | GUARD | AG-TOOL | src-tauri/src/ag/block_ops.rs | 927 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-059, BR-AG-DATA-010-GUARD-AG-AG-TOOL-059 | GUARD | AG-TOOL | src-tauri/src/ag/edit_support.rs | 278 |

#### BR-AG-DATA-011

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-011-API-AG-AG-TURN-017 | API | AG-TURN | src/services/agAssistService.ts | 9 |
| BR-AG-DATA-011-QUERY-AG-AG-TURN-081 | QUERY | AG-TURN | src/services/agAssistService.ts | 33 |
| BR-AG-DATA-011-QUERY-AG-AG-TURN-082 | QUERY | AG-TURN | src/services/agAssistService.ts | 53 |
| BR-AG-DATA-011-API-AG-AG-TURN-096 | API | AG-TURN | src/services/agAssistService.ts | 67 |
| BR-AG-DATA-011-API-AG-AG-TURN-097 | API | AG-TURN | src/services/agAssistService.ts | 90 |
| BR-AG-DATA-011-EFFECT-AG-AG-TURN-128 | EFFECT | AG-TURN | src/services/agAssistService.ts | 213 |
| BR-AG-DATA-011-DATA-AG-AG-TOOL-062 | DATA | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 615 |
| BR-AG-DATA-011-EFFECT-AG-AG-TOOL-070 | EFFECT | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 923 |

#### BR-AG-DATA-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-012-DATA-AG-AG-TOOL-063 | DATA | AG-TOOL | src-tauri/src/ag/turn_proposal_projection.rs | 96 |

#### BR-AG-DATA-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-013-RB-AG-AG-TOOL-065 | RB | AG-TOOL, AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 792 |

#### BR-AG-DATA-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-301 | QUERY | AG-TOOL | src-tauri/src/ag/xlsx_edit_tools.rs | 135 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-302 | QUERY | AG-TOOL | src-tauri/src/ag/xlsx_edit_tools.rs | 182 |
| BR-AG-DATA-014-EFFECT-AG-AG-TOOL-303 | EFFECT | AG-TOOL | src-tauri/src/ag/xlsx_edit_tools.rs | 245 |
| BR-AG-DATA-014-EFFECT-AG-AG-TOOL-324 | EFFECT | AG-TOOL | src-tauri/src/ag/xlsx_edit_tools.rs | 1403 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-322 | QUERY | AG-TOOL | src-tauri/src/ag/xlsx_ude_tools.rs | 267 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-323 | QUERY | AG-TOOL | src-tauri/src/ag/xlsx_ude_tools.rs | 408 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-325 | QUERY | AG-TOOL | src-tauri/src/ag/xlsx_ude_tools.rs | 720 |

#### BR-AG-DATA-014 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-113 | QUERY | AG-TOOL | src-tauri/src/ag/compute_tools.rs | 803 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-108 | QUERY | AG-TOOL | src-tauri/src/ag/spreadsheet_tools.rs | 125 |
| BR-AG-DATA-014-QUERY-AG-AG-TOOL-109 | QUERY | AG-TOOL | src-tauri/src/ag/spreadsheet_tools.rs | 144 |

#### BR-AG-DATA-015 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-015-GUARD-AG-AG-TOOL-100 | GUARD | AG-TOOL | src-tauri/src/ag/web_research.rs | 79 |
| BR-AG-DATA-015-RB-AG-AG-TOOL-101 | RB | AG-TOOL | src-tauri/src/ag/web_research.rs | 195 |

#### BR-AG-DATA-015 term_ref: TERM-CLOUD-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-015-EFFECT-AG-AG-TOOL-099 | EFFECT | AG-TOOL | src-tauri/src/ent/gateway/web.rs | 6 |

#### BR-AG-DATA-016 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-016-RB-AG-AG-TOOL-111 | RB | AG-TOOL | src-tauri/src/ag/format_convert_tools.rs | 138 |

#### BR-AG-DATA-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-005, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-005 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 498 |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-006, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-006 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 713 |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-007, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-007 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 765 |

#### BR-AG-DATA-017 term_ref: TERM-AG-024

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-002 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 166 |

#### BR-AG-DATA-017 term_ref: TERM-AG-025

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-003 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 410 |

#### BR-AG-DATA-018

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-010-API-ED-ED-EDIT-168, BR-AG-DATA-018-API-ED-ED-EDIT-168 | API | ED-EDIT, AG-TURN | src/services/edHtmlUdeBridge.ts | 20 |
| BR-AG-DATA-018-RB-AG-AG-ACTION-ENGINE-003, BR-AG-STATE-007-RB-AG-AG-ACTION-ENGINE-003 | RB | AG-ACTION-ENGINE | src-tauri/src/ag/action_meta_tools.rs | 327 |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-310 | QUERY | AG-TOOL | src-tauri/src/ag/docx_ude_tools.rs | 375 |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-311 | QUERY | AG-TOOL | src-tauri/src/ag/docx_ude_tools.rs | 615 |
| BR-AG-DATA-018-EFFECT-AG-AG-TOOL-312 | EFFECT | AG-TOOL | src-tauri/src/ag/docx_ude_tools.rs | 657 |
| BR-AG-DATA-018-API-AG-AG-TURN-090, BR-AG-STATE-006-API-AG-AG-TURN-090 | API | AG-TURN, SYS-UI-BRIDGE | src-tauri/src/ag/html_ude_tools.rs | 24 |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-326 | QUERY | AG-TOOL | src-tauri/src/ag/pptx_ude_tools.rs | 123 |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-327 | QUERY | AG-TOOL | src-tauri/src/ag/pptx_ude_tools.rs | 139 |
| BR-AG-DATA-018-QUERY-AG-AG-TOOL-320, BR-AG-DATA-002-QUERY-AG-AG-TOOL-320 | QUERY | AG-TOOL | src-tauri/src/ag/skill_registry.rs | 351 |

#### BR-AG-DATA-018 term_ref: TERM-AG-030

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-018-QUERY-AG-AG-ACTION-ENGINE-002 | QUERY | AG-ACTION-ENGINE | src-tauri/src/ag/action_meta_tools.rs | 97 |

#### BR-AG-DATA-018 term_ref: TERM-ED-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-RB-ED-ED-EDIT-155, BR-AG-DATA-018-RB-ED-ED-EDIT-155 | RB | ED-EDIT, AG-TOOL | src/services/edGeoMapRender.ts | 350 |

#### BR-AG-DATA-018 term_ref: TERM-ED-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-152, BR-AG-DATA-018-DATA-ED-ED-EDIT-152 | DATA | ED-EDIT, AG-TOOL | src/docxUde/catalogRegistry.ts | 7 |

#### BR-AG-DATA-019 term_ref: TERM-AG-031

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-004 | QUERY | AG-MODEL-CATALOG | src/services/referencePayloadAttachments.ts | 227 |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-005 | QUERY | AG-MODEL-CATALOG | src/store/modelStore.ts | 266 |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-003 | QUERY | AG-MODEL-CATALOG | src-tauri/src/ag/vision_tools.rs | 39 |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-008 | EFFECT | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 120 |
| BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-003 | QUERY | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 154 |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-001 | EFFECT | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 292 |
| BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-002 | QUERY | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 332 |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007 | EFFECT | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 543 |

#### BR-AG-DATA-019 term_ref: TERM-AG-037

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-006 | QUERY | AG-MODEL-CATALOG | src-tauri/src/ag/vision_observer.rs | 136 |
| BR-AG-DATA-019-EFFECT-AG-AG-MODEL-CATALOG-005 | EFFECT | AG-MODEL-CATALOG | src-tauri/src/ag/vision_observer.rs | 255 |

#### BR-AG-DATA-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-020-EFFECT-AG-AG-TURN-002, BR-AG-STATE-006-EFFECT-AG-AG-TURN-002 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src-tauri/src/ag/vision_observer.rs | 420 |

#### BR-AG-DATA-020 term_ref: TERM-REF-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-020-QUERY-AG-AG-TOOL-001 | QUERY | AG-TOOL | src-tauri/src/ag/attachments.rs | 186 |
| BR-AG-DATA-020-DATA-AG-AG-TURN-001 | DATA | AG-TURN | src-tauri/src/ag/attachments.rs | 488 |
| BR-AG-DATA-020-EFFECT-AG-AG-TOOL-003 | EFFECT | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 719 |
| BR-AG-DATA-020-QUERY-AG-AG-TOOL-002 | QUERY | AG-TOOL | src-tauri/src/ag/vision_tools.rs | 384 |

#### BR-AG-DATA-021

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-021-API-AG-AG-MAP-002 | API | AG-ACTION-ENGINE | src-tauri/src/ag/action_providers/mod.rs | 2765 |
| BR-AG-DATA-021-RB-AG-AG-MAP-001 | RB | AG-ACTION-ENGINE | src-tauri/src/map/mod.rs | 33 |

#### BR-AG-OBS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-035, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-035, BR-AG-STATE-001-EFFECT-AG-AG-TURN-035 | EFFECT | AG-TURN | src/services/agService.ts | 1906 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042 | EFFECT | AG-TURN | src/store/agStore.ts | 1053 |
| BR-AG-OBS-001-DATA-AG-AG-TOOL-043, BR-AG-DATA-008-DATA-AG-AG-TOOL-043, BR-SYS-DATA-008-DATA-AG-AG-TOOL-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_exec.rs | 281 |
| BR-AG-DATA-005-DATA-AG-AG-TOOL-059, BR-AG-OBS-001-DATA-AG-AG-TOOL-059 | DATA | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1038 |
| BR-AG-DATA-005-GUARD-AG-AG-TOOL-057, BR-AG-OBS-001-GUARD-AG-AG-TOOL-057 | GUARD | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1116 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-DATA-005-IO-AG-AG-TURN-056, BR-AG-OBS-001-IO-AG-AG-TURN-056 | IO | AG-TURN | src-tauri/src/ag/turn_events.rs | 845 |
| BR-AG-OBS-001-QUERY-AG-AG-TURN-048, BR-AG-PERSIST-001-QUERY-AG-AG-TURN-048, BR-SYS-DATA-008-QUERY-AG-AG-TURN-048 | QUERY | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 1116 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-AG-STATE-005-EFFECT-AG-AG-TURN-079, BR-AG-OBS-001-EFFECT-AG-AG-TURN-079 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 2023 |
| BR-AG-OBS-001-API-AG-AG-TURN-061, BR-AG-STATE-001-API-AG-AG-TURN-061 | API | AG-TURN | src-tauri/src/ag/verification.rs | 1267 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### BR-AG-OBS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-109, BR-AG-OBS-003-EFFECT-AG-AG-TURN-109 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src/services/feDevLog.ts | 157 |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105 | EFFECT | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/dev_log.rs | 565 |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-106, BR-AG-OBS-003-GUARD-AG-AG-TURN-106 | GUARD | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/turn_events.rs | 24 |
| BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112, BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112 | EFFECT | CLOUD-GATE, AG-TURN | src-tauri/src/ent/telemetry.rs | 379 |

#### BR-AG-OBS-002 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-107 | GUARD | AG-TURN, AG-VISUAL-WORKBENCH | src/services/feDevLog.ts | 75 |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-104 | GUARD | AG-TURN, AG-ACTION-ENGINE, AG-ASSIST | src-tauri/src/ag/dev_log.rs | 99 |
| BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111 | GUARD | CLOUD-GATE, AG-TURN | src-tauri/src/ent/telemetry.rs | 317 |

#### BR-AG-OBS-003 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-003-EFFECT-AG-AG-TURN-108 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src/services/feDevLog.ts | 121 |
| BR-AG-OBS-003-EFFECT-AG-AG-TURN-110 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src/services/feDevLog.ts | 140 |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-109, BR-AG-OBS-003-EFFECT-AG-AG-TURN-109 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src/services/feDevLog.ts | 157 |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105 | EFFECT | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/dev_log.rs | 565 |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-106, BR-AG-OBS-003-GUARD-AG-AG-TURN-106 | GUARD | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/turn_events.rs | 24 |
| BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112, BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112 | EFFECT | CLOUD-GATE, AG-TURN | src-tauri/src/ent/telemetry.rs | 379 |

#### BR-AG-PERSIST-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-001-API-AG-AG-TURN-001 | API | AG-TURN | src/services/agService.ts | 327 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-067, BR-SYS-STATE-007-QUERY-AG-AG-TURN-067 | QUERY | AG-TURN | src/services/agService.ts | 1550 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-068, BR-SYS-STATE-007-QUERY-AG-AG-TURN-068 | QUERY | AG-TURN, IPC-CALL | src/services/agService.ts | 1589 |
| BR-AG-PERSIST-001-API-AG-AG-TURN-004 | API | AG-TURN | src/services/agService.ts | 1719 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TOOL-046, BR-SYS-STATE-007-QUERY-AG-AG-TOOL-046 | QUERY | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 66 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-048, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-048, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-048 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 581 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-046, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-046, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-046 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 663 |
| BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048 | GUARD | AG-TURN | src-tauri/src/ag/history.rs | 428 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-020 | QUERY | AG-TURN | src-tauri/src/ag/history_routes.rs | 7 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-021 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 23 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-022 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 72 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-023 | QUERY | AG-TURN | src-tauri/src/ag/history_routes.rs | 111 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-047, BR-SYS-STATE-007-QUERY-AG-AG-TURN-047 | QUERY | AG-TURN | src-tauri/src/ag/history_routes.rs | 131 |
| BR-AG-PERSIST-001-API-AG-AG-TURN-025 | API | AG-TURN | src-tauri/src/ag/history_routes.rs | 168 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-026 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 186 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-024 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 225 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-043 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 561 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-041 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 717 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-049 | EFFECT | AG-TURN | src-tauri/src/ag/history_routes.rs | 823 |
| BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019 | API | AG-TURN | src-tauri/src/ag/turn_control.rs | 767 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-045, BR-SYS-STATE-007-QUERY-AG-AG-TURN-045 | QUERY | AG-TURN | src-tauri/src/ag/turn_events.rs | 1061 |
| BR-AG-OBS-001-QUERY-AG-AG-TURN-048, BR-AG-PERSIST-001-QUERY-AG-AG-TURN-048, BR-SYS-DATA-008-QUERY-AG-AG-TURN-048 | QUERY | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 1116 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### BR-AG-PERSIST-001 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 366 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-046 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 460 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-003 | QUERY | AG-TURN | src-tauri/src/ag/history.rs | 524 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-031 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 587 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-005 | QUERY | AG-TURN | src-tauri/src/ag/history.rs | 643 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-007 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 681 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-008 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 723 |
| BR-AG-STATE-001-API-AG-AG-TURN-070, BR-AG-PERSIST-001-API-AG-AG-TURN-070 | API | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 815 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-069, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-069 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/turn_events.rs | 1382 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-004 | QUERY | AG-TURN | src-tauri/src/de/routes.rs | 1592 |

#### BR-AG-PERSIST-001 term_ref: TERM-AG-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-030 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 232 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-002 | QUERY | AG-TURN | src-tauri/src/ag/history.rs | 314 |

#### BR-AG-PERSIST-001 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-047, BR-AG-STATE-001-EFFECT-AG-AG-TURN-047, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-047 | EFFECT | AG-TURN | src-tauri/src/ag/task.rs | 1656 |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | AG-TURN | src-tauri/src/ag/task.rs | 1997 |

#### BR-AG-PERSIST-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-002-QUERY-AG-AG-TURN-083 | QUERY | AG-TURN | src/store/agStore.ts | 122 |
| BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-129 | EFFECT | AG-TURN | src/store/agStore.ts | 150 |
| BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-130 | EFFECT | AG-TURN | src/store/agStore.ts | 172 |

#### BR-AG-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-001-RB-AG-AG-TURN-112 | RB | AG-TURN | src/components/ag/AgentSessionContext.tsx | 17 |
| BR-AG-STATE-001-RB-AG-AG-TURN-018 | RB | AG-TURN | src/components/ag/AgentSessionContext.tsx | 41 |
| BR-AG-STATE-001-RB-AG-AG-TURN-019 | RB | AG-TURN | src/components/ag/AgentSessionContext.tsx | 53 |
| BR-AG-STATE-001-RB-AG-AG-TURN-020 | RB | AG-TURN | src/components/ag/AgentSessionContext.tsx | 83 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-115 | EFFECT | AG-TURN | src/services/agContextCollector.ts | 299 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-122 | EFFECT | AG-TURN | src/services/agService.ts | 1382 |
| BR-AG-STATE-001-API-AG-AG-TURN-010 | API | AG-TURN | src/services/agService.ts | 1538 |
| BR-AG-STATE-001-API-AG-AG-TURN-002 | API | AG-TURN | src/services/agService.ts | 1660 |
| BR-AG-STATE-001-API-AG-AG-TURN-095 | API | AG-TURN | src/services/agService.ts | 1702 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-116 | EFFECT | AG-TURN | src/services/agService.ts | 1750 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-117 | EFFECT | AG-TURN | src/services/agService.ts | 1764 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-118 | EFFECT | AG-TURN | src/services/agService.ts | 1780 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-119 | EFFECT | AG-TURN | src/services/agService.ts | 1796 |
| BR-AG-STATE-001-API-AG-AG-TURN-005 | API | AG-TURN | src/services/agService.ts | 1812 |
| BR-AG-STATE-001-API-AG-AG-TURN-006 | API | AG-TURN | src/services/agService.ts | 3116 |
| BR-AG-STATE-001-API-AG-AG-TURN-007 | API | AG-TURN | src/services/agService.ts | 3151 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-112 | EFFECT | AG-TURN | src/services/agWorkspaceRuntime.ts | 18 |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-070 | QUERY | AG-TURN | src/services/agWorkspaceRuntime.ts | 31 |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-071 | QUERY | AG-TURN | src/services/agWorkspaceRuntime.ts | 43 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-113 | EFFECT | AG-TURN | src/services/agWorkspaceRuntime.ts | 62 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-114 | EFFECT | AG-TURN | src/services/agWorkspaceRuntime.ts | 82 |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-075 | QUERY | AG-TURN | src/store/agStore.ts | 650 |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-076 | QUERY | AG-TURN | src/store/agStore.ts | 663 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042 | EFFECT | AG-TURN | src/store/agStore.ts | 1053 |
| BR-AG-STATE-001-QUERY-AG-AG-TURN-077 | QUERY | AG-TURN | src/store/agStore.ts | 1483 |
| BR-AG-STATE-001-RB-AG-AG-TURN-015 | RB | AG-TURN | src/store/agStore.ts | 1519 |
| BR-AG-STATE-001-RB-AG-AG-TURN-016 | RB | AG-TURN | src/store/agStore.ts | 1532 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-086, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-086 | EFFECT | AG-TURN | src-tauri/src/ag/cancel_settlement.rs | 8 |
| BR-AG-STATE-001-RB-AG-AG-TURN-098, BR-AG-STATE-002-RB-AG-AG-TURN-098 | RB | AG-TURN | src-tauri/src/ag/core/engine.rs | 66 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-047, BR-AG-STATE-001-EFFECT-AG-AG-TURN-047, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-047 | EFFECT | AG-TURN | src-tauri/src/ag/task.rs | 1656 |
| BR-AG-STATE-001-API-AG-AG-TURN-070, BR-AG-PERSIST-001-API-AG-AG-TURN-070 | API | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 815 |
| BR-AG-STATE-001-RB-AG-AG-TURN-001, BR-SYS-STATE-007-RB-AG-AG-TURN-001 | RB | AG-TURN | src-tauri/src/ag/turn.rs | 112 |
| BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019 | API | AG-TURN | src-tauri/src/ag/turn_control.rs | 767 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-069, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-069 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/turn_events.rs | 1382 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-078, BR-AG-STATE-001-RB-AG-AG-TOOL-078 | RB | AG-TOOL, AG-TURN | src-tauri/src/ag/turn_loop_batch.rs | 1437 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-074 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 1061 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-075 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 1913 |
| BR-AG-STATE-001-RB-AG-AG-TOOL-085, BR-AG-STATE-002-RB-AG-AG-TOOL-085 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2899 |
| BR-AG-OBS-001-API-AG-AG-TURN-061, BR-AG-STATE-001-API-AG-AG-TURN-061 | API | AG-TURN | src-tauri/src/ag/verification.rs | 1267 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### BR-AG-STATE-001 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-035, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-035, BR-AG-STATE-001-EFFECT-AG-AG-TURN-035 | EFFECT | AG-TURN | src/services/agService.ts | 1906 |
| BR-AG-STATE-001-DATA-AG-AG-TURN-093 | DATA | AG-TURN | src-tauri/src/ag/core/mod.rs | 7 |
| BR-AG-STATE-001-API-AG-AG-TURN-094 | API | AG-TURN | src-tauri/src/ag/core/ports.rs | 11 |
| BR-AG-STATE-001-RB-AG-AG-TURN-095 | RB | AG-TURN | src-tauri/src/ag/core/resilience.rs | 17 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-097 | EFFECT | AG-TURN | src-tauri/src/ag/core/steer.rs | 10 |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034 | GUARD | AG-TURN | src-tauri/src/ag/turn_control.rs | 131 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-034, BR-AG-STATE-001-EFFECT-AG-AG-TURN-034 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 347 |
| BR-AG-STATE-001-IO-AG-AG-TURN-100 | IO | AG-TURN | src-tauri/src/ag/turn_core_adapter.rs | 56 |

#### BR-AG-STATE-001 term_ref: TERM-AG-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-004-DATA-AG-AG-TURN-046, BR-AG-STATE-001-DATA-AG-AG-TURN-046 | DATA | AG-TURN | src-tauri/src/ag/context.rs | 63 |
| BR-AG-DATA-004-GUARD-AG-AG-TURN-047, BR-AG-STATE-001-GUARD-AG-AG-TURN-047 | GUARD | AG-TURN | src-tauri/src/ag/model_output.rs | 1100 |

#### BR-AG-STATE-001 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033, BR-AG-STATE-001-EFFECT-AG-AG-TURN-033 | EFFECT | AG-TURN | src-tauri/src/ag/task.rs | 1726 |

#### BR-AG-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-API-AG-AG-TURN-011 | API | AG-TURN | src/services/agService.ts | 403 |
| BR-AG-STATE-002-EFFECT-AG-AG-TURN-123 | EFFECT | AG-TURN | src/services/agService.ts | 416 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-048, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-048, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-048 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 581 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-046, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-046, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-046 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 663 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-047, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-047 | EFFECT | AG-TOOL, DE-DIFF | src-tauri/src/ag/edit_runtime.rs | 17 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-001-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-002-EFFECT-AG-AG-TOOL-017 | EFFECT | AG-TOOL, DE-DIFF, ED-EDIT | src-tauri/src/ag/edit_runtime.rs | 72 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-058, BR-AG-DATA-009-GUARD-AG-AG-TOOL-058 | GUARD | AG-TOOL | src-tauri/src/ag/edit_support.rs | 100 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-059, BR-AG-DATA-010-GUARD-AG-AG-TOOL-059 | GUARD | AG-TOOL | src-tauri/src/ag/edit_support.rs | 278 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-001 | GUARD | AG-TOOL | src-tauri/src/ag/tool.rs | 102 |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-044, BR-SYS-DATA-008-DATA-AG-AG-TOOL-044 | DATA | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 15 |
| BR-AG-STATE-002-QUERY-AG-AG-TOOL-012, BR-AG-DATA-001-QUERY-AG-AG-TOOL-012, BR-WS-DATA-001-QUERY-AG-AG-TOOL-012 | QUERY | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 630 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-045, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-045 | GUARD | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1316 |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_registry.rs | 211 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-078, BR-AG-STATE-001-RB-AG-AG-TOOL-078 | RB | AG-TOOL, AG-TURN | src-tauri/src/ag/turn_loop_batch.rs | 1437 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-068 | RB | AG-TOOL | src-tauri/src/ag/turn_tool_dispatch.rs | 89 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-067 | RB | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 1387 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-066 | GUARD | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 1533 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-069 | RB | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 1682 |
| BR-AG-STATE-001-RB-AG-AG-TOOL-085, BR-AG-STATE-002-RB-AG-AG-TOOL-085 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2899 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### BR-AG-STATE-002 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-001-RB-AG-AG-TURN-098, BR-AG-STATE-002-RB-AG-AG-TURN-098 | RB | AG-TURN | src-tauri/src/ag/core/engine.rs | 66 |

#### BR-AG-STATE-002 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-112 | DATA | AG-TOOL | src-tauri/src/ag/compute_tools.rs | 576 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-096 | RB | AG-TOOL | src-tauri/src/ag/core/scheduler.rs | 47 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-001 | RB | AG-TOOL | src-tauri/src/ag/tool.rs | 60 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-098 | GUARD | AG-TOOL | src-tauri/src/ag/tool_platform.rs | 246 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-038 | EFFECT | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 587 |

#### BR-AG-STATE-002 term_ref: TERM-AG-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-RB-AG-AG-TOOL-072 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2987 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-018 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 3065 |

#### BR-AG-STATE-002 term_ref: TERM-AG-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-GUARD-AG-AG-TOOL-033, BR-AG-STATE-002-GUARD-AG-AG-TOOL-033 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 1402 |

#### BR-AG-STATE-002 term_ref: TERM-AG-032

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-003-GUARD-AG-AG-TOOL-110, BR-AG-STATE-002-GUARD-AG-AG-TOOL-110 | GUARD | AG-TOOL, AG-TURN | src-tauri/src/ag/tool_registry.rs | 49 |

#### BR-AG-STATE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-001 | RB | AG-ASSIST | src-tauri/src/ag/assist.rs | 40 |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-010 | EFFECT | AG-ASSIST | src-tauri/src/ag/assist_runtime.rs | 145 |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-001, BR-AG-VERIFY-001-EFFECT-AG-AG-ASSIST-001 | EFFECT | AG-ASSIST | src-tauri/src/ag/assist_runtime.rs | 188 |

#### BR-AG-STATE-003 term_ref: TERM-AG-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-007 | RB | AG-ASSIST | src/components/ed/Editor.tsx | 2074 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-002 | RB | AG-ASSIST | src/components/ed/Editor.tsx | 3986 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-004 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 36 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-005 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 60 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-006 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 78 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-003 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 96 |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-002 | EFFECT | AG-ASSIST | src/services/agAssistService.ts | 141 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-008 | RB | AG-ASSIST | src/store/assistStore.ts | 98 |

#### BR-AG-STATE-003 term_ref: TERM-AG-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-009 | RB | AG-ASSIST | src/components/ag/AutocompleteOverlay.tsx | 18 |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-003 | EFFECT | AG-ASSIST | src/components/ed/Editor.tsx | 2272 |

#### BR-AG-STATE-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-004-API-AG-AG-TURN-014 | API | AG-TURN | src/services/agService.ts | 246 |
| BR-AG-STATE-004-API-AG-AG-TURN-015 | API | AG-TURN | src/services/agService.ts | 263 |
| BR-AG-STATE-004-API-AG-AG-TURN-016 | API | AG-TURN | src/services/agService.ts | 281 |
| BR-AG-STATE-004-EFFECT-AG-AG-TURN-126 | EFFECT | AG-TURN | src/services/agService.ts | 577 |
| BR-AG-STATE-004-EFFECT-AG-AG-TURN-127 | EFFECT | AG-TURN | src/services/agService.ts | 897 |
| BR-AG-STATE-004-API-AG-AG-TURN-013 | API | AG-TURN | src/services/agService.ts | 1154 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### BR-AG-STATE-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-005-EFFECT-AG-AG-TURN-071 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 686 |
| BR-AG-STATE-005-EFFECT-AG-AG-TURN-079, BR-AG-OBS-001-EFFECT-AG-AG-TURN-079 | EFFECT | AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 2023 |

#### BR-AG-STATE-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-018-API-AG-AG-TURN-090, BR-AG-STATE-006-API-AG-AG-TURN-090 | API | AG-TURN, SYS-UI-BRIDGE | src-tauri/src/ag/html_ude_tools.rs | 24 |

#### BR-AG-STATE-006 term_ref: TERM-AG-027

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-006-RB-AG-AG-VISUAL-WORKBENCH-004 | RB | AG-VISUAL-WORKBENCH | src-tauri/src/ag/visual_self_check.rs | 194 |

#### BR-AG-STATE-006 term_ref: TERM-AG-037

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-006-EFFECT-AG-AG-VISUAL-WORKBENCH-005 | EFFECT | AG-VISUAL-WORKBENCH | src-tauri/src/ag/vision_observer.rs | 381 |
| BR-AG-DATA-020-EFFECT-AG-AG-TURN-002, BR-AG-STATE-006-EFFECT-AG-AG-TURN-002 | EFFECT | AG-TURN, AG-VISUAL-WORKBENCH | src-tauri/src/ag/vision_observer.rs | 420 |

#### BR-AG-STATE-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-007-API-AG-AG-ACTION-ENGINE-001 | API | AG-ACTION-ENGINE | src-tauri/src/ag/action_providers/mod.rs | 58 |

#### BR-AG-STATE-007 term_ref: TERM-AG-028

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-003-GUARD-AG-AG-ACTION-ENGINE-001, BR-AG-STATE-007-GUARD-AG-AG-ACTION-ENGINE-001 | GUARD | AG-ACTION-ENGINE | src-tauri/src/ag/policy_engine.rs | 154 |

#### BR-AG-STATE-007 term_ref: TERM-AG-029

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-018-RB-AG-AG-ACTION-ENGINE-003, BR-AG-STATE-007-RB-AG-AG-ACTION-ENGINE-003 | RB | AG-ACTION-ENGINE | src-tauri/src/ag/action_meta_tools.rs | 327 |

#### BR-AG-UI-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-UI-001-RB-AG-AG-TURN-022 | RB | AG-TURN | src/components/ag/AgentPanel.tsx | 156 |
| BR-AG-UI-001-RB-AG-AG-TURN-021 | RB | AG-TURN | src/components/ag/AgentSessionsPanel.tsx | 113 |
| BR-AG-UI-001-IO-AG-AG-TURN-062 | IO | AG-TURN | src/components/ag/AgentVerificationPanel.tsx | 60 |
| BR-AG-UI-001-RB-AG-AG-TURN-023 | RB | AG-TURN | src/components/ag/Composer.tsx | 320 |
| BR-AG-UI-001-RB-AG-AG-TURN-024 | RB | AG-TURN | src/components/ag/DecisionBar.tsx | 35 |
| BR-AG-UI-001-RB-AG-AG-TURN-025 | RB | AG-TURN | src/components/ag/EditQueueBar.tsx | 22 |
| BR-AG-UI-001-RB-AG-AG-TURN-026 | RB | AG-TURN | src/components/ag/InlineAssistPopover.tsx | 25 |
| BR-AG-UI-001-EFFECT-AG-AG-TURN-111 | EFFECT | AG-TURN | src/components/ag/MessageMath.tsx | 246 |
| BR-AG-UI-001-RB-AG-AG-TURN-027 | RB | AG-TURN | src/components/ag/ModelConfig.tsx | 44 |
| BR-AG-UI-001-RB-AG-AG-TURN-028 | RB | AG-TURN | src/components/ag/PlanCard.tsx | 18 |
| BR-AG-UI-001-RB-AG-AG-TURN-029 | RB | AG-TURN | src/components/ag/TaskRunDock.tsx | 64 |
| BR-AG-UI-001-RB-AG-AG-TURN-030 | RB | AG-TURN | src/components/ag/useChatScrollFollow.ts | 13 |
| BR-AG-UI-001-RB-AG-AG-TURN-032 | RB | AG-TURN | src/store/assistStore.ts | 287 |
| BR-AG-UI-001-RB-AG-AG-TURN-031 | RB | AG-TURN | src/store/modelStore.ts | 499 |

#### BR-AG-UI-001 term_ref: TERM-AG-011

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-UI-001-RB-AG-AG-TURN-013 | RB | AG-TURN | src/components/ag/MessageFlow.tsx | 12 |
| BR-AG-UI-001-RB-AG-AG-TURN-014 | RB | AG-TURN | src/components/ag/MessageList.tsx | 40 |
| BR-AG-UI-001-RB-AG-AG-TURN-012 | RB | AG-TURN | src/components/ag/MessageMarkdown.tsx | 25 |

#### BR-AG-UI-001 term_ref: TERM-AG-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-058, BR-AG-UI-001-EFFECT-AG-AG-TURN-058 | EFFECT | AG-TURN | src/components/ag/DecisionBar.tsx | 54 |

#### BR-AG-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-001, BR-AG-VERIFY-001-EFFECT-AG-AG-ASSIST-001 | EFFECT | AG-ASSIST | src-tauri/src/ag/assist_runtime.rs | 188 |
| BR-AG-VERIFY-001-GUARD-AG-AG-TURN-020 | GUARD | AG-TURN | src-tauri/src/ag/turn.rs | 160 |
| BR-AG-VERIFY-001-RB-AG-AG-TURN-076 | RB | AG-TURN | src-tauri/src/ag/turn_loop_provider.rs | 6 |
| BR-AG-VERIFY-001-EFFECT-AG-AG-TURN-077 | EFFECT | AG-TURN | src-tauri/src/ag/turn_loop_provider.rs | 125 |
| BR-AG-VERIFY-001-EFFECT-AG-AG-ACTION-ENGINE-002 | EFFECT | AG-ACTION-ENGINE | src-tauri/src/ent/gateway/web.rs | 136 |

#### BR-AG-VERIFY-001 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-001-RB-AG-AG-TURN-099 | RB | AG-TURN | src-tauri/src/ag/core/replay.rs | 19 |

#### BR-AG-VERIFY-002 term_ref: TERM-AG-024

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-002-GUARD-AG-AG-VISUAL-WORKBENCH-001 | GUARD | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 68 |

#### BR-AG-VERIFY-002 term_ref: TERM-AG-026

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-005, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-005 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 498 |

#### BR-AG-VERIFY-002 term_ref: TERM-SYS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-007, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-007 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 765 |

#### BR-AG-VERIFY-002 term_ref: TERM-SYS-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-017-API-AG-AG-VISUAL-WORKBENCH-006, BR-AG-VERIFY-002-API-AG-AG-VISUAL-WORKBENCH-006 | API | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 713 |

#### BR-AG-VERIFY-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-003-GUARD-AG-AG-ACTION-ENGINE-001, BR-AG-STATE-007-GUARD-AG-AG-ACTION-ENGINE-001 | GUARD | AG-ACTION-ENGINE | src-tauri/src/ag/policy_engine.rs | 154 |
| BR-AG-VERIFY-003-GUARD-AG-AG-TOOL-110, BR-AG-STATE-002-GUARD-AG-AG-TOOL-110 | GUARD | AG-TOOL, AG-TURN | src-tauri/src/ag/tool_registry.rs | 49 |

#### BR-AST-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-001-API-AST-AST-MEMORY-951, BR-AST-DATA-004-API-AST-AST-MEMORY-951 | API | AST-MEMORY | src/services/astService.ts | 37 |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940 | API | AST-MEMORY, REF-INJECT, IPC-CALL | src-tauri/src/ast/routes.rs | 62 |
| BR-AST-DATA-001-API-AST-AST-MEMORY-941, BR-AST-DATA-003-API-AST-AST-MEMORY-941, BR-AST-DATA-004-API-AST-AST-MEMORY-941 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 110 |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-901, BR-AST-DATA-002-QUERY-AST-AST-MEMORY-901 | QUERY | AST-MEMORY | src-tauri/src/ast/store.rs | 26 |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-902 | QUERY | AST-MEMORY | src-tauri/src/ast/store.rs | 59 |
| BR-SYS-DATA-007-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-001-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-903 | QUERY | AST-MEMORY, REF-INJECT | src-tauri/src/ast/store.rs | 81 |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-904, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-904 | QUERY | AST-MEMORY | src-tauri/src/ast/store.rs | 100 |

#### BR-AST-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-002-API-AST-AST-MEMORY-953, BR-AST-DATA-003-API-AST-AST-MEMORY-953 | API | AST-MEMORY | src/services/astService.ts | 67 |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | AG-TURN, AST-MEMORY | src-tauri/src/ag/memory_assembly.rs | 301 |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-912, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-912 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 412 |
| BR-AST-DATA-002-API-AST-AST-MEMORY-943, BR-AST-DATA-003-API-AST-AST-MEMORY-943 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 197 |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-901, BR-AST-DATA-002-QUERY-AST-AST-MEMORY-901 | QUERY | AST-MEMORY | src-tauri/src/ast/store.rs | 26 |
| BR-AST-DATA-002-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-003-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-005-QUERY-AST-AST-MEMORY-920 | QUERY | AST-MEMORY | src-tauri/src/ast/supply.rs | 35 |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-934, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-934 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 321 |

#### BR-AST-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-RB-WS-AST-MEMORY-028, BR-AST-DATA-003-RB-WS-AST-MEMORY-028, BR-AST-DATA-004-RB-WS-AST-MEMORY-028 | RB | AST-MEMORY | src/components/ws/MemoryPanel.tsx | 62 |
| BR-AST-DATA-001-API-AST-AST-MEMORY-941, BR-AST-DATA-003-API-AST-AST-MEMORY-941, BR-AST-DATA-004-API-AST-AST-MEMORY-941 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 110 |
| BR-AST-DATA-002-API-AST-AST-MEMORY-943, BR-AST-DATA-003-API-AST-AST-MEMORY-943 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 197 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-944, BR-AST-DATA-003-API-AST-AST-MEMORY-944 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 234 |
| BR-AST-DATA-002-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-003-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-005-QUERY-AST-AST-MEMORY-920 | QUERY | AST-MEMORY | src-tauri/src/ast/supply.rs | 35 |
| BR-AST-DATA-003-QUERY-AST-AST-MEMORY-931, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-931 | QUERY | AST-MEMORY | src-tauri/src/ast/user.rs | 81 |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-932, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-932 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 141 |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-933, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-933 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 249 |

#### BR-AST-DATA-003 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | AG-TURN, AST-MEMORY | src-tauri/src/ag/memory_assembly.rs | 301 |

#### BR-AST-DATA-003 term_ref: TERM-AST-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-950, BR-AST-DATA-003-API-AST-AST-MEMORY-950 | API | AST-MEMORY | src/services/astService.ts | 24 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-954, BR-AST-DATA-003-API-AST-AST-MEMORY-954 | API | AST-MEMORY | src/services/astService.ts | 80 |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940 | API | AST-MEMORY, REF-INJECT, IPC-CALL | src-tauri/src/ast/routes.rs | 62 |

#### BR-AST-DATA-003 term_ref: TERM-AST-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-002-API-AST-AST-MEMORY-953, BR-AST-DATA-003-API-AST-AST-MEMORY-953 | API | AST-MEMORY | src/services/astService.ts | 67 |
| BR-AST-DATA-003-QUERY-AST-AST-MEMORY-930 | QUERY | AST-MEMORY | src-tauri/src/ast/user.rs | 51 |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-934, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-934 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 321 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-935, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-935 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 349 |

#### BR-AST-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-RB-WS-AST-MEMORY-028, BR-AST-DATA-003-RB-WS-AST-MEMORY-028, BR-AST-DATA-004-RB-WS-AST-MEMORY-028 | RB | AST-MEMORY | src/components/ws/MemoryPanel.tsx | 62 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-910, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-910 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 98 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-911, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-911 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 280 |
| BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-915 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 360 |
| BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-912, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-912 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 412 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-942, BR-AST-DATA-004-API-AST-AST-MEMORY-942 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 160 |
| BR-AST-DATA-004-API-AST-AST-MEMORY-945 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 291 |
| BR-AST-DATA-001-QUERY-AST-AST-MEMORY-904, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-904 | QUERY | AST-MEMORY | src-tauri/src/ast/store.rs | 100 |

#### BR-AST-DATA-004 term_ref: TERM-AST-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-001-API-AST-AST-MEMORY-951, BR-AST-DATA-004-API-AST-AST-MEMORY-951 | API | AST-MEMORY | src/services/astService.ts | 37 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-952, BR-AST-DATA-004-API-AST-AST-MEMORY-952 | API | AST-MEMORY | src/services/astService.ts | 54 |
| BR-AST-DATA-004-API-AST-AST-MEMORY-956 | API | AST-MEMORY | src/services/astService.ts | 126 |
| BR-SYS-DATA-007-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-001-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-903 | QUERY | AST-MEMORY, REF-INJECT | src-tauri/src/ast/store.rs | 81 |

#### BR-AST-DATA-004 term_ref: TERM-AST-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-001-API-AST-AST-MEMORY-941, BR-AST-DATA-003-API-AST-AST-MEMORY-941, BR-AST-DATA-004-API-AST-AST-MEMORY-941 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 110 |
| BR-AST-DATA-003-QUERY-AST-AST-MEMORY-931, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-931 | QUERY | AST-MEMORY | src-tauri/src/ast/user.rs | 81 |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-932, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-932 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 141 |
| BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-933, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-933 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 249 |

#### BR-AST-DATA-004 term_ref: TERM-AST-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-961, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-961 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 86 |

#### BR-AST-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-961, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-961 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 86 |
| BR-AST-DATA-002-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-003-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-005-QUERY-AST-AST-MEMORY-920 | QUERY | AST-MEMORY | src-tauri/src/ast/supply.rs | 35 |

#### BR-AST-DATA-005 term_ref: TERM-AST-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-005-QUERY-AST-AST-MEMORY-960 | QUERY | AST-MEMORY | src-tauri/src/ast/session.rs | 50 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-962, BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-962 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 229 |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-963 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 253 |
| BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-964 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 353 |

#### BR-AST-DATA-006 term_ref: TERM-AST-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-DATA-006-RB-AST-AST-MEMORY-965 | RB | AST-MEMORY | src-tauri/src/ast/tier_guard.rs | 72 |

#### BR-AST-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-STATE-001-API-AST-AST-MEMORY-952, BR-AST-DATA-004-API-AST-AST-MEMORY-952 | API | AST-MEMORY | src/services/astService.ts | 54 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-954, BR-AST-DATA-003-API-AST-AST-MEMORY-954 | API | AST-MEMORY | src/services/astService.ts | 80 |
| BR-AST-STATE-001-RB-AST-AST-MEMORY-001 | RB | AST-MEMORY | src-tauri/src/ast/capture.rs | 63 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-910, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-910 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 98 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-911, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-911 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 280 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-913 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 446 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-914 | EFFECT | AST-MEMORY | src-tauri/src/ast/capture.rs | 469 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-942, BR-AST-DATA-004-API-AST-AST-MEMORY-942 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 160 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-944, BR-AST-DATA-003-API-AST-AST-MEMORY-944 | API | AST-MEMORY, IPC-CALL | src-tauri/src/ast/routes.rs | 234 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-962, BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-962 | EFFECT | AST-MEMORY | src-tauri/src/ast/session.rs | 229 |
| BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-935, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-935 | EFFECT | AST-MEMORY | src-tauri/src/ast/user.rs | 349 |

#### BR-AST-STATE-002 term_ref: TERM-AST-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-STATE-002-API-AST-AST-MEMORY-955 | API | AST-MEMORY | src/services/astService.ts | 105 |
| BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-966 | EFFECT | AST-MEMORY | src-tauri/src/ast/reclassify.rs | 139 |
| BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-967 | EFFECT | AST-MEMORY | src-tauri/src/ast/routes.rs | 329 |

#### BR-CBT-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CBT-DATA-001-DATA-CBT-CBT-BUILD-001 | DATA | CBT-BUILD | src-tauri/src/cbt/apply.rs | 12 |
| BR-CBT-DATA-001-DATA-CBT-CBT-BUILD-002 | DATA | CBT-BUILD | src-tauri/src/cbt/apply.rs | 37 |

#### BR-CBT-PERSIST-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CBT-PERSIST-001-EFFECT-CBT-CBT-BUILD-001 | EFFECT | CBT-BUILD | src-tauri/src/cbt/build.rs | 99 |
| BR-CBT-PERSIST-001-QUERY-CBT-CBT-BUILD-001 | QUERY | CBT-BUILD | src-tauri/src/cbt/build.rs | 128 |

#### BR-CBT-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CBT-STATE-001-RB-CBT-CBT-BUILD-002 | RB | CBT-BUILD | src-tauri/src/cbt/build.rs | 59 |

#### BR-CBT-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CBT-STATE-002-GUARD-CBT-CBT-BUILD-001 | GUARD | CBT-BUILD | src-tauri/src/cbt/takeover.rs | 35 |
| BR-CBT-STATE-002-RB-CBT-CBT-BUILD-001 | RB | CBT-BUILD | src-tauri/src/cbt/takeover.rs | 54 |

#### BR-CORE-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-441 | EFFECT | ED-EDIT | src/components/ed/Editor.tsx | 594 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-442 | EFFECT | ED-EDIT | src/components/ed/Editor.tsx | 629 |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-356, BR-ED-STATE-003-RB-ED-ED-EDIT-356 | RB | ED-EDIT | src/components/ed/Editor.tsx | 1102 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR | src/components/ed/Editor.tsx | 3677 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136 | EFFECT | ED-EDIT | src/docxUde/adapters.ts | 52 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-503 | EFFECT | ED-EDIT | src/docxUde/adapters.ts | 547 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-455 | QUERY | ED-EDIT | src/docxUde/adapters.ts | 854 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-504 | EFFECT | ED-EDIT | src/docxUde/adapters.ts | 881 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-456 | QUERY | ED-EDIT | src/docxUde/adapters.ts | 933 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-505 | EFFECT | ED-EDIT | src/docxUde/adapters.ts | 960 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-143, BR-CORE-STATE-001-DATA-ED-ED-EDIT-143 | DATA | ED-EDIT | src/docxUde/fingerprint.ts | 5 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-139, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-139 | EFFECT | ED-EDIT | src/docxUde/sideDomains.ts | 19 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-134, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-134 | EFFECT | ED-EDIT | src/docxUde/spanOps.ts | 16 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-135, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-135 | EFFECT | ED-EDIT | src/docxUde/state.ts | 31 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-528 | EFFECT | ED-EDIT | src/docxUde/state.ts | 478 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-529 | EFFECT | ED-EDIT | src/docxUde/state.ts | 682 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-145, BR-CORE-STATE-001-DATA-ED-ED-EDIT-145 | DATA | ED-EDIT | src/docxUde/types.ts | 6 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-163, BR-CORE-STATE-001-DATA-ED-ED-EDIT-163 | DATA | ED-EDIT | src/htmlUde/ops.ts | 17 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-164 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 34 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-435 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 489 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-436 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 524 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-160, BR-CORE-STATE-001-DATA-ED-ED-EDIT-160 | DATA | ED-EDIT | src/htmlUde/types.ts | 2 |
| BR-CORE-STATE-001-EFFECT-DE-ED-EDIT-010 | EFFECT | DE-DIFF, ED-EDIT | src/services/deService.ts | 702 |
| BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001 | API | DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY | src/services/deService.ts | 878 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-355 | API | ED-EDIT | src/services/edDraft.ts | 22 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-356 | API | ED-EDIT | src/services/edDraft.ts | 72 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-357 | API | ED-EDIT | src/services/edDraft.ts | 106 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-358 | API | ED-EDIT | src/services/edDraft.ts | 167 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-443 | EFFECT | ED-EDIT | src/services/edEditQueue.ts | 90 |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-357 | RB | ED-EDIT | src/services/edEditQueue.ts | 105 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-444 | EFFECT | ED-EDIT | src/services/edEditQueue.ts | 190 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-445 | EFFECT | ED-EDIT | src/services/edEditQueue.ts | 220 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-446 | EFFECT | ED-EDIT | src/services/edEditQueue.ts | 242 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-417 | QUERY | ED-EDIT | src/services/edEditQueue.ts | 257 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-418 | QUERY | ED-EDIT | src/services/edEditQueue.ts | 289 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-447 | EFFECT | ED-EDIT | src/services/edEditQueue.ts | 327 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-120, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-120 | EFFECT | ED-EDIT, DE-DIFF | src/services/edHeadlessPm.ts | 168 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-399 | EFFECT | ED-EDIT | src/services/edHeadlessPm.ts | 198 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-401 | EFFECT | ED-EDIT | src/services/edLocate.ts | 37 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-388 | QUERY | ED-EDIT | src/services/edLocate.ts | 53 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-402 | EFFECT | ED-EDIT | src/services/edLocate.ts | 78 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-393 | EFFECT | ED-EDIT | src/services/edLocate.ts | 109 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-392 | QUERY | ED-EDIT | src/services/edLocate.ts | 525 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-180, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-180 | EFFECT | ED-EDIT, DE-DIFF | src/services/edRichDocDiffRuntime.ts | 9 |
| BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001 | EFFECT | DE-DIFF, ED-EDIT, WS-SAVE | src/services/edService.ts | 173 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-310, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-310 | EFFECT | ED-EDIT, DE-DIFF | src/services/edService.ts | 1613 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-351 | API | ED-EDIT | src/services/edService.ts | 1754 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-398 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 95 |
| BR-CORE-STATE-001-API-ED-ED-EDIT-346 | API | ED-EDIT | src/services/edSessionAdapter.ts | 111 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146 | EFFECT | ED-EDIT | src/services/edUdeBridge.ts | 43 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-387 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 67 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-471 | EFFECT | ED-EDIT | src/services/edUdeBridge.ts | 88 |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-370 | RB | ED-EDIT | src/store/edStore.ts | 742 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-513 | EFFECT | ED-EDIT | src/store/sheetNavStore.ts | 44 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-514 | EFFECT | ED-EDIT | src/store/sheetNavStore.ts | 56 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-515 | EFFECT | ED-EDIT | src/store/sheetNavStore.ts | 69 |
| BR-CORE-STATE-001-QUERY-ED-ED-EDIT-459 | QUERY | ED-EDIT | src/store/sheetNavStore.ts | 85 |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-373 | RB | ED-EDIT | src/store/sheetNavStore.ts | 121 |
| BR-CORE-STATE-001-EFFECT-DE-DE-DIFF-005 | EFFECT | DE-DIFF, ED-EDIT, WS-SAVE | src-tauri/src/de/routes.rs | 650 |

#### BR-CORE-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001 | API | DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY | src/services/deService.ts | 878 |
| BR-CORE-STATE-002-EFFECT-DE-DE-DIFF-007 | EFFECT | DE-DIFF, WS-DIFF-APPLY | src-tauri/src/de/routes.rs | 940 |

#### BR-CORE-STATE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR | src/components/ed/Editor.tsx | 3677 |
| BR-CORE-STATE-003-EFFECT-DE-ED-EDIT-011 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR, WS-SAVE | src/services/deService.ts | 805 |
| BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-305 | EFFECT | DE-DIFF | src/services/deService.ts | 831 |
| BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001 | API | DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY | src/services/deService.ts | 878 |
| BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001 | EFFECT | DE-DIFF, ED-EDIT, WS-SAVE | src/services/edService.ts | 173 |
| BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-006 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR, WS-SAVE | src-tauri/src/de/routes.rs | 815 |

#### BR-DE-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-RB-DE-DE-DIFF-010 | RB | DE-DIFF | src/components/de/DiffAllActionsBar.tsx | 20 |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | DE-DIFF | src/components/de/DiffCard.tsx | 459 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-011 | RB | DE-DIFF | src/components/de/DiffList.tsx | 11 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR | src/components/ed/Editor.tsx | 3677 |
| BR-ED-DATA-013-RB-ED-ED-EDIT-348, BR-ED-STATE-003-RB-ED-ED-EDIT-348, BR-DE-DATA-001-RB-ED-ED-EDIT-348 | RB | ED-EDIT, DE-DIFF | src/components/ed/PlainTextEditor.tsx | 224 |
| BR-DE-DATA-001-RB-ED-ED-EDIT-395 | RB | ED-EDIT | src/components/ed/ReviewDocks.tsx | 114 |
| BR-DE-DATA-001-RB-ED-ED-EDIT-396 | RB | ED-EDIT | src/components/ed/ReviewDocks.tsx | 242 |
| BR-DE-DATA-001-RB-ED-ED-EDIT-403 | RB | ED-EDIT | src/components/ed/richDocDiffAdapter.ts | 130 |
| BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024 | API | DE-DIFF, AG-TURN | src/diffCore/awareness.ts | 8 |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | DE-DIFF, ED-EDIT | src/diffCore/coordinator.ts | 6 |
| BR-DE-DATA-001-QUERY-DE-DE-DIFF-008 | QUERY | DE-DIFF | src/diffCore/coordinator.ts | 189 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-318 | EFFECT | DE-DIFF | src/diffCore/coordinator.ts | 237 |
| BR-DE-DATA-001-API-DE-DE-DIFF-021, BR-DE-STATE-001-API-DE-DE-DIFF-021 | API | DE-DIFF | src/diffCore/hostRegistry.ts | 7 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-022, BR-DE-STATE-001-EFFECT-DE-DE-DIFF-022 | EFFECT | DE-DIFF, ED-EDIT | src/diffCore/navigator.ts | 14 |
| BR-DE-DATA-001-DATA-DE-DE-DIFF-020, BR-DE-STATE-001-DATA-DE-DE-DIFF-020 | DATA | DE-DIFF | src/diffCore/types.ts | 5 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-312 | EFFECT | DE-DIFF | src/services/deService.ts | 202 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-313 | EFFECT | DE-DIFF | src/services/deService.ts | 252 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-314 | EFFECT | DE-DIFF | src/services/deService.ts | 504 |
| BR-DE-DATA-001-QUERY-DE-DE-DIFF-007 | QUERY | DE-DIFF | src/services/deService.ts | 578 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-315 | EFFECT | DE-DIFF | src/services/deService.ts | 1047 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-316 | EFFECT | DE-DIFF | src/services/deService.ts | 1527 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-317 | EFFECT | DE-DIFF | src/services/deService.ts | 1577 |
| BR-DE-DATA-001-EFFECT-DOC-DOC-CONVERT-345 | EFFECT | DOC-CONVERT | src/services/docServicePptx.ts | 676 |
| BR-DE-DATA-001-API-DOC-DOC-CONVERT-019 | API | DOC-CONVERT | src/services/docServicePptx.ts | 691 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-007, BR-DE-STATE-001-RB-DE-DE-DIFF-007 | RB | DE-DIFF, ED-EDIT | src/store/deStore.ts | 322 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-008 | RB | DE-DIFF | src/store/deStore.ts | 621 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-009 | RB | DE-DIFF | src/store/deStore.ts | 634 |
| BR-DE-DATA-002-DATA-AG-AG-TOOL-060, BR-DE-DATA-001-DATA-AG-AG-TOOL-060 | DATA | AG-TOOL, DE-DIFF | src-tauri/src/ag/edit_projection.rs | 12 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-001-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-002-EFFECT-AG-AG-TOOL-017 | EFFECT | AG-TOOL, DE-DIFF, ED-EDIT | src-tauri/src/ag/edit_runtime.rs | 72 |
| BR-DE-DATA-001-GUARD-DE-DE-DIFF-005 | GUARD | DE-DIFF | src-tauri/src/de/generate.rs | 87 |
| BR-DE-DATA-001-API-DE-DE-DIFF-030, BR-DE-STATE-001-API-DE-DE-DIFF-030 | API | DE-DIFF | src-tauri/src/de/routes.rs | 193 |
| BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006 | IO | DE-DIFF | src-tauri/src/de/store.rs | 74 |
| BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031 | GUARD | DE-DIFF | src-tauri/src/doc/pptx_session/mod.rs | 208 |

#### BR-DE-DATA-001 term_ref: TERM-DE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-180, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-180 | EFFECT | ED-EDIT, DE-DIFF | src/services/edRichDocDiffRuntime.ts | 9 |

#### BR-DE-DATA-001 term_ref: TERM-DE-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-RB-DE-DE-DIFF-006 | RB | DE-DIFF | src-tauri/src/ag/block_ops.rs | 918 |

#### BR-DE-DATA-001 term_ref: TERM-ED-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-RB-AG-AG-TOOL-016, BR-ED-DATA-001-RB-AG-AG-TOOL-016, BR-DE-DATA-001-RB-AG-AG-TOOL-016 | RB | AG-TOOL | src-tauri/src/ag/block_ops.rs | 501 |

#### BR-DE-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | DE-DIFF | src/components/de/DiffCard.tsx | 459 |
| BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025 | API | DE-DIFF, AG-TURN | src/diffCore/udeSummary.ts | 4 |
| BR-DE-DATA-002-EFFECT-DE-DE-DIFF-304 | EFFECT | DE-DIFF | src/services/deService.ts | 638 |
| BR-DE-DATA-002-DATA-AG-AG-TOOL-060, BR-DE-DATA-001-DATA-AG-AG-TOOL-060 | DATA | AG-TOOL, DE-DIFF | src-tauri/src/ag/edit_projection.rs | 12 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017, BR-AG-DATA-003-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-001-EFFECT-AG-AG-TOOL-017, BR-DE-DATA-002-EFFECT-AG-AG-TOOL-017 | EFFECT | AG-TOOL, DE-DIFF, ED-EDIT | src-tauri/src/ag/edit_runtime.rs | 72 |
| BR-DE-DATA-002-DATA-DE-DE-DIFF-001 | DATA | DE-DIFF | src-tauri/src/de/generate.rs | 41 |

#### BR-DE-DATA-002 term_ref: TERM-DE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006 | IO | DE-DIFF | src-tauri/src/de/store.rs | 74 |

#### BR-DE-DATA-002 term_ref: TERM-DE-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-EFFECT-DE-DE-DIFF-009 | EFFECT | DE-DIFF | src/services/deService.ts | 615 |
| BR-DE-DATA-002-RB-ED-DE-DIFF-028 | RB | DE-DIFF | src/services/edImageOps.ts | 547 |
| BR-DE-DATA-002-IO-DE-DE-DIFF-002 | IO | DE-DIFF | src-tauri/src/de/store.rs | 34 |
| BR-DE-DATA-002-QUERY-DE-DE-DIFF-002 | QUERY | DE-DIFF | src-tauri/src/de/store.rs | 109 |
| BR-DE-DATA-002-EFFECT-WS-DE-DIFF-004 | EFFECT | DE-DIFF | src-tauri/src/workspace/diff_apply.rs | 232 |

#### BR-DE-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | DE-DIFF, ED-EDIT | src/diffCore/coordinator.ts | 6 |
| BR-DE-DATA-003-QUERY-DE-DE-DIFF-004 | QUERY | DE-DIFF | src/diffCore/coordinator.ts | 118 |
| BR-DE-DATA-003-EFFECT-DE-DE-DIFF-308 | EFFECT | DE-DIFF | src/services/deService.ts | 405 |
| BR-DE-DATA-003-GUARD-DE-DE-DIFF-003 | GUARD | DE-DIFF | src-tauri/src/de/expiry.rs | 62 |
| BR-DE-DATA-003-GUARD-DE-DE-DIFF-006 | GUARD | DE-DIFF | src-tauri/src/de/lifecycle.rs | 111 |

#### BR-DE-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-354, BR-ED-DATA-011-RB-ED-ED-EDIT-354, BR-DE-DATA-004-RB-ED-ED-EDIT-354 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 298 |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-319 | EFFECT | DE-DIFF | src/diffCore/navigator.ts | 91 |
| BR-DE-DATA-004-API-DE-DE-DIFF-307 | API | DE-DIFF | src/diffCore/navigator.ts | 124 |
| BR-DE-DATA-004-API-DE-DE-DIFF-301 | API | DE-DIFF | src/services/xlsxService.ts | 823 |
| BR-DE-DATA-004-API-DE-DE-DIFF-302 | API | DE-DIFF | src/services/xlsxService.ts | 837 |
| BR-DE-DATA-004-API-DE-DE-DIFF-304 | API | DE-DIFF | src/services/xlsxService.ts | 853 |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-301 | EFFECT | DE-DIFF | src-tauri/src/de/xlsx_diff.rs | 440 |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-302 | EFFECT | DE-DIFF | src-tauri/src/de/xlsx_diff.rs | 725 |
| BR-DE-DATA-004-EFFECT-DE-DE-DIFF-303 | EFFECT | DE-DIFF | src-tauri/src/de/xlsx_diff.rs | 909 |

#### BR-DE-DATA-004 term_ref: TERM-DOC-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 271 |

#### BR-DE-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-009 | QUERY | DE-DIFF | src/diffCore/coordinator.ts | 261 |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-306 | EFFECT | DE-DIFF | src/diffCore/hostRegistry.ts | 21 |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-307 | EFFECT | DE-DIFF | src/diffCore/hostRegistry.ts | 39 |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-005 | QUERY | DE-DIFF | src/diffCore/hostRegistry.ts | 54 |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-309 | EFFECT | DE-DIFF | src/diffCore/hostRegistry.ts | 67 |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-310 | EFFECT | DE-DIFF | src/diffCore/hostRegistry.ts | 90 |
| BR-DE-DATA-005-QUERY-DE-DE-DIFF-006 | QUERY | DE-DIFF | src/diffCore/hostRegistry.ts | 114 |
| BR-DE-DATA-005-API-DE-DE-DIFF-306 | API | DE-DIFF | src/diffCore/hostRegistry.ts | 139 |
| BR-DE-DATA-005-EFFECT-DE-DE-DIFF-311 | EFFECT | DE-DIFF | src/diffCore/hostRegistry.ts | 200 |

#### BR-DE-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001 | EFFECT | DE-DIFF, ED-EDIT, ED-DECOR | src/components/ed/Editor.tsx | 3677 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-313, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-313 | EFFECT | ED-EDIT, DE-DIFF | src/components/ed/ReviewDocks.tsx | 11 |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | DE-DIFF, ED-EDIT | src/diffCore/coordinator.ts | 6 |
| BR-DE-STATE-001-RB-DE-DE-DIFF-001 | RB | DE-DIFF | src-tauri/src/de/mod.rs | 123 |

#### BR-DE-STATE-001 term_ref: TERM-DE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-021, BR-DE-STATE-001-API-DE-DE-DIFF-021 | API | DE-DIFF | src/diffCore/hostRegistry.ts | 7 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-022, BR-DE-STATE-001-EFFECT-DE-DE-DIFF-022 | EFFECT | DE-DIFF, ED-EDIT | src/diffCore/navigator.ts | 14 |
| BR-DE-DATA-001-DATA-DE-DE-DIFF-020, BR-DE-STATE-001-DATA-DE-DE-DIFF-020 | DATA | DE-DIFF | src/diffCore/types.ts | 5 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-007, BR-DE-STATE-001-RB-DE-DE-DIFF-007 | RB | DE-DIFF, ED-EDIT | src/store/deStore.ts | 322 |
| BR-DE-STATE-001-RB-DE-DE-DIFF-002 | RB | DE-DIFF | src/store/deStore.ts | 428 |
| BR-DE-DATA-001-API-DE-DE-DIFF-030, BR-DE-STATE-001-API-DE-DE-DIFF-030 | API | DE-DIFF | src-tauri/src/de/routes.rs | 193 |

#### BR-DE-STATE-001 term_ref: TERM-DE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | DE-DIFF | src/components/de/DiffCard.tsx | 459 |

#### BR-DE-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-STATE-002-GUARD-DE-DE-DIFF-001 | GUARD | DE-DIFF | src-tauri/src/de/expiry.rs | 34 |
| BR-DE-STATE-002-QUERY-DE-DE-DIFF-001 | QUERY | DE-DIFF | src-tauri/src/de/lifecycle.rs | 56 |
| BR-DE-STATE-002-GUARD-DE-DE-DIFF-002 | GUARD | DE-DIFF | src-tauri/src/de/lifecycle.rs | 83 |
| BR-DE-STATE-002-EFFECT-DE-DE-DIFF-001 | EFFECT | DE-DIFF | src-tauri/src/de/lifecycle.rs | 133 |

#### BR-DOC-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001 | GUARD | DOC-CONVERT | src-tauri/src/doc/convert.rs | 87 |
| BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-001 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 137 |
| BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-002 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 150 |
| BR-DOC-DATA-001-QUERY-DOC-DOC-CONVERT-002 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/markdown.rs | 19 |
| BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-025 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/markdown.rs | 170 |
| BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-026 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/markdown.rs | 417 |

#### BR-DOC-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114 | EFFECT | ED-EDIT | src/components/ed/CommentsPanel.tsx | 309 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-317, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-317 | EFFECT | ED-EDIT | src/components/ed/HeaderFooterRichEditor.tsx | 13 |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-111, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-111 | EFFECT | ED-EDIT | src/components/ed/NotesEditorPanel.tsx | 43 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122 | RB | ED-EDIT | src/components/ed/PptxEditor.tsx | 199 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-312, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-312 | EFFECT | ED-EDIT | src/components/ed/StylesGalleryDock.tsx | 16 |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-537 | EFFECT | ED-EDIT | src/components/ed/extensions/ProtectedDocxObject.ts | 25 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-041, BR-DOC-DATA-002-GUARD-ED-ED-EDIT-041 | GUARD | ED-EDIT | src/components/ed/extensions/ProtectedDocxObject.ts | 114 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-030 | RB | ED-EDIT | src/documentLayout/semantics.ts | 368 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-001-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-004-DATA-DOC-DOC-CONVERT-080 | DATA | DOC-CONVERT, ED-EDIT | src/docxEngine/blockAnchors.ts | 2 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-115, BR-ED-DATA-003-DATA-ED-ED-EDIT-115 | DATA | ED-EDIT | src/docxEngine/commentsPatch.ts | 59 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-112, BR-ED-DATA-003-RB-ED-ED-EDIT-112 | RB | ED-EDIT | src/docxEngine/documentThemes.ts | 65 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-108, BR-ED-DATA-003-RB-ED-ED-EDIT-108 | RB | ED-EDIT | src/docxEngine/headerFooterPatch.ts | 112 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-109, BR-ED-DATA-003-RB-ED-ED-EDIT-109 | RB | ED-EDIT | src/docxEngine/notesPatch.ts | 98 |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-338 | EFFECT | DOC-CONVERT | src/docxEngine/parse-block-passes.ts | 22 |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-337 | EFFECT | DOC-CONVERT | src/docxEngine/parse-block-passes.ts | 103 |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-336 | EFFECT | DOC-CONVERT | src/docxEngine/parse-block-passes.ts | 161 |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-335 | EFFECT | DOC-CONVERT | src/docxEngine/parse-block-passes.ts | 237 |
| BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-339 | EFFECT | DOC-CONVERT | src/docxEngine/parse-fields.ts | 232 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105 | RB | ED-EDIT | src/docxEngine/pmToDocxPatch.ts | 2895 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-085, BR-ED-DATA-003-DATA-DOC-DOC-CONVERT-085 | DATA | DOC-CONVERT, ED-EDIT | src/docxEngine/section.ts | 467 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-153, BR-ED-DATA-003-DATA-ED-ED-EDIT-153 | DATA | ED-EDIT | src/docxEngine/styleCascadeResolver.ts | 4 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-106, BR-ED-DATA-003-RB-ED-ED-EDIT-106 | RB | ED-EDIT | src/docxEngine/styleRegistry.ts | 148 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-110, BR-ED-DATA-003-DATA-ED-ED-EDIT-110 | DATA | ED-EDIT | src/docxEngine/v2SessionStore.ts | 119 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-142, BR-DOC-DATA-002-DATA-ED-ED-EDIT-142 | DATA | ED-EDIT | src/docxUde/linter.ts | 7 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-120, BR-ED-DATA-003-DATA-ED-ED-EDIT-120 | DATA | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 47 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-334 | QUERY | DOC-CONVERT | src/services/docService.ts | 794 |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044 | EFFECT | ED-EDIT | src/services/edService.ts | 1042 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-130, BR-ED-DATA-003-DATA-ED-ED-EDIT-130 | DATA | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 54 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-016 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 41 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-004 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 82 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-021, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-021 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 105 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-009, BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-009 | DATA | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 39 |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-011, BR-WS-DATA-001-GUARD-DOC-DOC-CONVERT-011 | GUARD | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 335 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-015, BR-WS-DATA-001-IO-DOC-DOC-CONVERT-015 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 569 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-013, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-013 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 767 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-190 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/archive.rs | 51 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-191 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/archive.rs | 103 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-192 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/blank.rs | 226 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-326 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/blank.rs | 337 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-327 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/blank.rs | 351 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-005 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/body.rs | 104 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-001 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/body.rs | 162 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-006 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/body.rs | 258 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-021 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/html.rs | 779 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-024 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/images.rs | 231 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-196 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/layout.rs | 267 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-201 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/layout.rs | 497 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-017 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/layout.rs | 654 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-208 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/layout.rs | 719 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-197 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/layout.rs | 851 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-007 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/math.rs | 389 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-008 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/math.rs | 870 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-210 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/ooxml_validator.rs | 310 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-194, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-194 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/patch.rs | 29 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-195 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/patch.rs | 632 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-204 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/protected_text.rs | 435 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-215 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/protected_text.rs | 562 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-216 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/protected_text.rs | 619 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-240 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/quality_check.rs | 90 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-020 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read.rs | 42 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-211 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/read.rs | 61 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-193, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-193 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read.rs | 557 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-217 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/read.rs | 614 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-010 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read_paragraphs.rs | 325 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-210 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/read_paragraphs.rs | 536 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-009 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read_runs.rs | 340 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-011 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read_tables.rs | 256 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-212 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/read_tables.rs | 394 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-012 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sdt.rs | 138 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-014 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sdt.rs | 216 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-213 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/sdt.rs | 250 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-218 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sdt.rs | 321 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-199 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sections.rs | 604 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-016 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sections.rs | 849 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-018 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sections.rs | 1038 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-019 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/sections.rs | 1086 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-003 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/styles.rs | 90 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-002 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/styles.rs | 522 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-004 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/styles.rs | 782 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-211 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/text_patch.rs | 142 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-013 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/toc.rs | 175 |
| BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-214 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_docx/toc.rs | 260 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-015 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/toc.rs | 312 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-205 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/toc.rs | 558 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-206 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/toc.rs | 650 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-022 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/write_blocks.rs | 315 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-023 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/write_blocks.rs | 584 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-012 | DATA | DOC-CONVERT | src-tauri/src/doc/native_docx.rs | 79 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-198 | DATA | DOC-CONVERT | src-tauri/src/doc/native_docx.rs | 193 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-200 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx.rs | 206 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-213 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 391 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 427 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 572 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-001 | DATA | DOC-CONVERT | src-tauri/src/doc/style_subset.rs | 71 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-002 | DATA | DOC-CONVERT | src-tauri/src/doc/style_subset.rs | 97 |

#### BR-DOC-DATA-002 term_ref: TERM-DOC-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-008 | DATA | DOC-CONVERT | src-tauri/src/doc/docx_cell_shading.rs | 7 |

#### BR-DOC-DATA-002 term_ref: TERM-DOC-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-230 | GUARD | DOC-CONVERT | src-tauri/src/doc/pptx_validator.rs | 263 |

#### BR-DOC-DATA-002 term_ref: TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-012 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 671 |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-014 | GUARD | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 1497 |

#### BR-DOC-DATA-002 term_ref: TERM-ED-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-154, BR-DOC-DATA-002-DATA-ED-ED-EDIT-154 | DATA | ED-EDIT | src/components/ed/extensions/CoverPage.ts | 6 |

#### BR-DOC-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-011 | DATA | DOC-CONVERT | src-tauri/src/doc/block_backfill.rs | 26 |
| BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-003 | DATA | DOC-CONVERT | src-tauri/src/doc/block_backfill.rs | 212 |
| BR-DOC-DATA-003-GUARD-DOC-DOC-CONVERT-015 | GUARD | DOC-CONVERT | src-tauri/src/doc/block_backfill.rs | 259 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-016 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 41 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-021, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-021 | IO | DOC-CONVERT | src-tauri/src/doc/edit_chain.rs | 105 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-009, BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-009 | DATA | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 39 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-194, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-194 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/patch.rs | 29 |
| BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-193, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-193 | RB | DOC-CONVERT | src-tauri/src/doc/native_docx/read.rs | 557 |
| BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-261 | RB | DOC-CONVERT | src-tauri/src/doc/routes.rs | 828 |

#### BR-DOC-DATA-003 term_ref: TERM-DOC-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 572 |

#### BR-DOC-DATA-003 term_ref: TERM-DOC-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 427 |

#### BR-DOC-DATA-003 term_ref: TERM-DOC-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-010, BR-DOC-DATA-003-QUERY-AG-AG-TURN-010 | QUERY | AG-TURN | src-tauri/src/ag/blocks.rs | 671 |

#### BR-DOC-DATA-003 term_ref: TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-013, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-013 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 767 |

#### BR-DOC-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 271 |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-354, BR-ED-DATA-011-RB-ED-ED-EDIT-354, BR-DE-DATA-004-RB-ED-ED-EDIT-354 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 298 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-332 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/charts.rs | 143 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-330 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_xlsx/charts.rs | 304 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-331 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_xlsx/charts.rs | 389 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-302 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_xlsx/reader.rs | 292 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-333 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_xlsx/reader.rs | 386 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303 | QUERY | DOC-CONVERT | src-tauri/src/doc/native_xlsx/reader.rs | 1131 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-311 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/structure.rs | 46 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-312 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/structure.rs | 364 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-313 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/structure.rs | 438 |
| BR-DOC-DATA-004-IO-DOC-DOC-CONVERT-301 | IO | DOC-CONVERT | src-tauri/src/doc/native_xlsx/writer_parts.rs | 9 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-304 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/writer_parts.rs | 185 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-334 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 535 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-323 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 698 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-324 | EFFECT | DOC-CONVERT | src-tauri/src/doc/native_xlsx/writer_sheet.rs | 822 |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-308 | RB | DOC-CONVERT | src-tauri/src/doc/xlsx_formula.rs | 3017 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-322 | EFFECT | DOC-CONVERT | src-tauri/src/doc/xlsx_formula.rs | 3159 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-320 | QUERY | DOC-CONVERT | src-tauri/src/doc/xlsx_formula.rs | 3835 |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-321 | RB | DOC-CONVERT | src-tauri/src/doc/xlsx_formula.rs | 3982 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-304 | QUERY | DOC-CONVERT | src-tauri/src/doc/xlsx_styles.rs | 232 |
| BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-310 | EFFECT | DOC-CONVERT | src-tauri/src/doc/xlsx_styles.rs | 1664 |
| BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-325 | QUERY | DOC-CONVERT | src-tauri/src/doc/xlsx_styles.rs | 2100 |
| BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-309 | RB | DOC-CONVERT | src-tauri/src/doc/xlsx_validator.rs | 467 |

#### BR-DOC-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-005-API-DOC-DOC-CONVERT-017 | API | DOC-CONVERT | src/services/docService.ts | 455 |
| BR-DOC-DATA-005-API-DOC-DOC-CONVERT-018 | API | DOC-CONVERT | src/services/docService.ts | 476 |
| BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-343 | EFFECT | DOC-CONVERT | src/services/docService.ts | 539 |
| BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-344 | EFFECT | DOC-CONVERT | src/services/docService.ts | 566 |

#### BR-DOC-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-001 | API | DOC-CONVERT | src/services/docService.ts | 596 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-002 | API | DOC-CONVERT | src/services/docService.ts | 694 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-003 | API | DOC-CONVERT | src/services/docService.ts | 752 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-004 | API | DOC-CONVERT | src/services/docService.ts | 841 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-005 | API | DOC-CONVERT | src/services/docService.ts | 876 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-006 | API | DOC-CONVERT | src/services/docService.ts | 901 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-007 | API | DOC-CONVERT | src/services/docService.ts | 934 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-008 | API | DOC-CONVERT | src/services/docService.ts | 959 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-009 | API | DOC-CONVERT | src/services/docService.ts | 992 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-010 | API | DOC-CONVERT | src/services/docServicePptx.ts | 435 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-013 | API | DOC-CONVERT | src/services/docServicePptx.ts | 455 |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-340 | EFFECT | DOC-CONVERT | src/services/docServicePptx.ts | 467 |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-341 | EFFECT | DOC-CONVERT | src/services/docServicePptx.ts | 487 |
| BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-342 | EFFECT | DOC-CONVERT | src/services/docServicePptx.ts | 499 |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-335 | QUERY | DOC-CONVERT | src/services/docServicePptx.ts | 511 |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-336 | QUERY | DOC-CONVERT | src/services/docServicePptx.ts | 532 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-012 | API | DOC-CONVERT | src/services/docServicePptx.ts | 552 |
| BR-DOC-STATE-001-API-DOC-DOC-EDIT-011 | API | DOC-CONVERT | src/services/docServicePptx.ts | 570 |
| BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-337 | QUERY | DOC-CONVERT | src/services/docServicePptx.ts | 586 |
| BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-338 | QUERY | DOC-CONVERT | src/services/docServicePptx.ts | 602 |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-014 | API | DOC-CONVERT | src/services/docServicePptx.ts | 617 |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-015 | API | DOC-CONVERT | src/services/docServicePptx.ts | 646 |
| BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-339 | QUERY | DOC-CONVERT | src/services/docServicePptx.ts | 721 |
| BR-DOC-STATE-001-API-DOC-DOC-CONVERT-016 | API | DOC-CONVERT | src/services/docServicePptx.ts | 736 |
| BR-DOC-STATE-001-RB-DOC-DOC-CONVERT-001 | RB | DOC-CONVERT | src-tauri/src/doc/convert.rs | 54 |

#### BR-ED-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-RB-ED-ED-EDIT-378 | RB | ED-EDIT | src/components/ed/HeaderFooterRichEditor.tsx | 372 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-024, BR-ED-DATA-003-RB-ED-ED-EDIT-024 | RB | ED-EDIT | src/components/ed/ImageMoveControls.tsx | 47 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-509 | EFFECT | ED-EDIT | src/components/ed/extensions/BlockIdExtension.ts | 113 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-154, BR-DOC-DATA-002-DATA-ED-ED-EDIT-154 | DATA | ED-EDIT | src/components/ed/extensions/CoverPage.ts | 6 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-002, BR-ED-DATA-007-DATA-ED-ED-EDIT-002 | DATA | ED-EDIT | src/components/ed/extensions/TableIdExtension.ts | 18 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-399 | RB | ED-EDIT | src/components/ed/extensions/index.ts | 341 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-400 | RB | ED-EDIT | src/components/ed/extensions/shapeHandles.ts | 8 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-097, BR-ED-DATA-003-RB-ED-ED-EDIT-097 | RB | ED-EDIT | src/components/ed/pasteOptions.ts | 264 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-001-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-004-DATA-DOC-DOC-CONVERT-080 | DATA | DOC-CONVERT, ED-EDIT | src/docxEngine/blockAnchors.ts | 2 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-365 | EFFECT | ED-EDIT | src/docxEngine/blockAnchors.ts | 87 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-364 | EFFECT | ED-EDIT | src/docxEngine/blockAnchors.ts | 116 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-363 | EFFECT | ED-EDIT | src/docxEngine/blockAnchors.ts | 142 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-362 | EFFECT | ED-EDIT | src/docxEngine/blockAnchors.ts | 168 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-361 | EFFECT | ED-EDIT | src/docxEngine/blockAnchors.ts | 194 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104 | RB | ED-EDIT | src/docxEngine/docxToPmJson.ts | 1515 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136 | EFFECT | ED-EDIT | src/docxUde/adapters.ts | 52 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-007-EFFECT-ED-ED-EDIT-138 | EFFECT | ED-EDIT | src/docxUde/blockAndObjectOps.ts | 42 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-496 | EFFECT | ED-EDIT | src/docxUde/blockAndObjectOps.ts | 933 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-152, BR-AG-DATA-018-DATA-ED-ED-EDIT-152 | DATA | ED-EDIT, AG-TOOL | src/docxUde/catalogRegistry.ts | 7 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-133 | DATA | ED-EDIT | src/docxUde/charIndexMap.ts | 14 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-143, BR-CORE-STATE-001-DATA-ED-ED-EDIT-143 | DATA | ED-EDIT | src/docxUde/fingerprint.ts | 5 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-467 | QUERY | ED-EDIT | src/docxUde/linter.ts | 54 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-141, BR-ED-DATA-003-DATA-ED-ED-EDIT-141 | DATA | ED-EDIT | src/docxUde/projector.ts | 9 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-140, BR-ED-DATA-003-DATA-ED-ED-EDIT-140 | DATA | ED-EDIT | src/docxUde/queryEngine.ts | 8 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-144, BR-ED-DATA-003-DATA-ED-ED-EDIT-144 | DATA | ED-EDIT | src/docxUde/schema.ts | 7 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-526 | EFFECT | ED-EDIT | src/docxUde/sideDomains.ts | 285 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-134, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-134 | EFFECT | ED-EDIT | src/docxUde/spanOps.ts | 16 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-135, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-135 | EFFECT | ED-EDIT | src/docxUde/state.ts | 31 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-145, BR-CORE-STATE-001-DATA-ED-ED-EDIT-145 | DATA | ED-EDIT | src/docxUde/types.ts | 6 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-420 | QUERY | ED-EDIT | src/services/edBlockOps.ts | 634 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-448 | EFFECT | ED-EDIT | src/services/edBlockOps.ts | 657 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-449 | EFFECT | ED-EDIT | src/services/edBlockOps.ts | 671 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-450 | EFFECT | ED-EDIT | src/services/edBlockOps.ts | 685 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-155, BR-AG-DATA-018-RB-ED-ED-EDIT-155 | RB | ED-EDIT, AG-TOOL | src/services/edGeoMapRender.ts | 350 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-120, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-120 | EFFECT | ED-EDIT, DE-DIFF | src/services/edHeadlessPm.ts | 168 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-024, BR-ED-DATA-003-QUERY-ED-ED-EDIT-024 | QUERY | ED-EDIT | src/services/edImageOps.ts | 251 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-021, BR-ED-DATA-003-QUERY-ED-ED-EDIT-021 | QUERY | ED-EDIT | src/services/edImageOps.ts | 624 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-022, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-022, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-022 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 653 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-023, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-023, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-023 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 694 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-025, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-025, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-025 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 785 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-437 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 597 |
| BR-AG-DATA-003-RB-AG-AG-TOOL-016, BR-ED-DATA-001-RB-AG-AG-TOOL-016, BR-DE-DATA-001-RB-AG-AG-TOOL-016 | RB | AG-TOOL | src-tauri/src/ag/block_ops.rs | 501 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-004, BR-ED-DATA-001-GUARD-AG-AG-TOOL-004, BR-ED-DATA-003-GUARD-AG-AG-TOOL-004 | GUARD | AG-TOOL | src-tauri/src/ag/edit_image_runtime.rs | 8 |

#### BR-ED-DATA-001 term_ref: TERM-ED-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-001 | DATA | ED-EDIT | src/components/ed/extensions/BlockIdExtension.ts | 164 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-094 | RB | ED-EDIT | src/services/edEditQueue.ts | 146 |

#### BR-ED-DATA-001 term_ref: TERM-ED-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146 | EFFECT | ED-EDIT | src/services/edUdeBridge.ts | 43 |

#### BR-ED-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012 | RB | ED-EDIT | src/services/edService.ts | 708 |

#### BR-ED-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114 | EFFECT | ED-EDIT | src/components/ed/CommentsPanel.tsx | 309 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-386 | RB | ED-EDIT | src/components/ed/FlowMinimap.tsx | 14 |
| BR-ED-DATA-003-API-ED-ED-EDIT-366 | API | ED-EDIT | src/components/ed/FunctionPlotDialog.tsx | 100 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-364 | RB | ED-EDIT | src/components/ed/FunctionPlotDialog.tsx | 149 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-100 | EFFECT | ED-EDIT | src/components/ed/HeaderFooterInlineBar.tsx | 36 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-317, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-317 | EFFECT | ED-EDIT | src/components/ed/HeaderFooterRichEditor.tsx | 13 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-099 | EFFECT | ED-EDIT | src/components/ed/HorizontalRuler.tsx | 295 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-024, BR-ED-DATA-003-RB-ED-ED-EDIT-024 | RB | ED-EDIT | src/components/ed/ImageMoveControls.tsx | 47 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-351 | RB | ED-EDIT | src/components/ed/MultiPageSpreadView.tsx | 18 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-394 | RB | ED-EDIT | src/components/ed/MusicScoreDialog.tsx | 67 |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-111, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-111 | EFFECT | ED-EDIT | src/components/ed/NotesEditorPanel.tsx | 43 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-425 | QUERY | ED-EDIT | src/components/ed/OutlinePanel.tsx | 106 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-379 | RB | ED-EDIT | src/components/ed/PageThumbnailCard.tsx | 190 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-098 | EFFECT | ED-EDIT | src/components/ed/PasteOptionsChip.tsx | 39 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-313, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-313 | EFFECT | ED-EDIT, DE-DIFF | src/components/ed/ReviewDocks.tsx | 11 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-312, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-312 | EFFECT | ED-EDIT | src/components/ed/StylesGalleryDock.tsx | 16 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-398 | RB | ED-EDIT | src/components/ed/VisualDiagramDialog.tsx | 90 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-096 | RB | ED-EDIT | src/components/ed/edCommands.ts | 340 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-532 | EFFECT | ED-EDIT | src/components/ed/extensions/ImageIdExtension.ts | 12 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-357 | EFFECT | ED-EDIT | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 92 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-103, BR-ED-DATA-007-DATA-ED-ED-EDIT-103 | DATA | ED-EDIT | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 230 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-384 | QUERY | ED-EDIT | src/components/ed/extensions/Pagination.ts | 416 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-348 | GUARD | ED-EDIT | src/components/ed/extensions/Pagination.ts | 435 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-358 | QUERY | ED-EDIT | src/components/ed/extensions/Pagination.ts | 452 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-019 | GUARD | ED-EDIT | src/components/ed/extensions/Pagination.ts | 579 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-400 | EFFECT | ED-EDIT | src/components/ed/extensions/Pagination.ts | 717 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-020 | GUARD | ED-EDIT | src/components/ed/extensions/Pagination.ts | 1137 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-018 | GUARD | ED-EDIT | src/components/ed/extensions/Pagination.ts | 1193 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-038 | DATA | ED-EDIT | src/components/ed/extensions/Pagination.ts | 1240 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-005 | RB | ED-EDIT | src/components/ed/extensions/Pagination.ts | 1859 |
| BR-ED-DATA-003-GUARD-ED-ED-EDIT-041, BR-DOC-DATA-002-GUARD-ED-ED-EDIT-041 | GUARD | ED-EDIT | src/components/ed/extensions/ProtectedDocxObject.ts | 114 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-020, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-020 | EFFECT | ED-EDIT | src/components/ed/extensions/ResizableImage.ts | 289 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-452 | QUERY | ED-EDIT | src/components/ed/extensions/TocBlock.ts | 122 |
| BR-ED-DATA-003-API-ED-ED-EDIT-365 | API | ED-EDIT | src/components/ed/extensions/TocBlock.ts | 141 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-376 | QUERY | ED-EDIT | src/components/ed/extensions/paginationFastPath.ts | 39 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-092 | RB | ED-EDIT | src/components/ed/extensions/prosemirrorPerf.ts | 124 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-397 | EFFECT | ED-EDIT | src/components/ed/extensions/prosemirrorPerf.ts | 138 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-398 | EFFECT | ED-EDIT | src/components/ed/extensions/prosemirrorPerf.ts | 157 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-316 | DATA | ED-EDIT | src/components/ed/noteSettings.ts | 4 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-097, BR-ED-DATA-003-RB-ED-ED-EDIT-097 | RB | ED-EDIT | src/components/ed/pasteOptions.ts | 264 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-401 | RB | ED-EDIT | src/components/ed/pptx/ChartDataModal.tsx | 12 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-402 | RB | ED-EDIT | src/components/ed/pptx/PptxInlineAiPopover.tsx | 95 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-382 | RB | ED-EDIT | src/components/ed/pptx/PptxRibbon.tsx | 492 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-389 | RB | ED-EDIT | src/components/ed/pptx/SlideCanvasStage.tsx | 151 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-390 | RB | ED-EDIT | src/components/ed/pptx/SlideInspectorDrawer.tsx | 351 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-391 | RB | ED-EDIT | src/components/ed/pptx/SlideNotesDrawer.tsx | 4 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-388 | RB | ED-EDIT | src/components/ed/pptx/SlideThumbnailRail.tsx | 101 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-101 | EFFECT | ED-EDIT | src/components/ed/printLinks.ts | 18 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-408 | RB | ED-EDIT | src/components/ed/useViewportCenterZoom.ts | 60 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-107 | RB | ED-EDIT | src/documentLayout/cjkTypography.ts | 65 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-374 | EFFECT | ED-EDIT | src/documentLayout/editorAdapter.ts | 62 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-032 | RB | ED-EDIT | src/documentLayout/editorAdapter.ts | 95 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-037 | RB | ED-EDIT | src/documentLayout/editorFonts.ts | 6 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-031 | RB | ED-EDIT | src/documentLayout/engine.ts | 130 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-039, BR-PRV-DATA-002-RB-ED-ED-EDIT-039 | RB | ED-EDIT | src/documentLayout/engine.ts | 177 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-033 | RB | ED-EDIT | src/documentLayout/engine.ts | 281 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-373 | EFFECT | ED-EDIT | src/documentLayout/pageObjects.ts | 27 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-372 | EFFECT | ED-EDIT | src/documentLayout/pageObjects.ts | 138 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-035 | RB | ED-EDIT | src/documentLayout/pageObjects.ts | 222 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-052, BR-PRV-DATA-002-RB-ED-ED-EDIT-052 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-lines.ts | 30 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-368 | EFFECT | ED-EDIT | src/documentLayout/pagination-lines.ts | 84 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-367 | EFFECT | ED-EDIT | src/documentLayout/pagination-lines.ts | 109 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-366 | EFFECT | ED-EDIT | src/documentLayout/pagination-lines.ts | 306 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-362 | QUERY | ED-EDIT | src/documentLayout/pagination-lines.ts | 652 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-361 | QUERY | ED-EDIT | src/documentLayout/pagination-lines.ts | 709 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-360 | QUERY | ED-EDIT | src/documentLayout/pagination-lines.ts | 730 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-359 | QUERY | ED-EDIT | src/documentLayout/pagination-lines.ts | 798 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-040 | RB | ED-EDIT | src/documentLayout/pagination-loop.ts | 18 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-365 | QUERY | ED-EDIT | src/documentLayout/pagination-measure.ts | 20 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-053, BR-PRV-DATA-002-RB-ED-ED-EDIT-053 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-measure.ts | 32 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-364 | QUERY | ED-EDIT | src/documentLayout/pagination-measure.ts | 261 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-371 | EFFECT | ED-EDIT | src/documentLayout/pagination-measure.ts | 287 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-370 | EFFECT | ED-EDIT | src/documentLayout/pagination-measure.ts | 330 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-363 | QUERY | ED-EDIT | src/documentLayout/pagination-measure.ts | 423 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-369 | EFFECT | ED-EDIT | src/documentLayout/pagination-measure.ts | 449 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-050, BR-PRV-DATA-002-RB-ED-ED-EDIT-050 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-sections.ts | 16 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-358 | EFFECT | ED-EDIT | src/documentLayout/pagination-sections.ts | 663 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-359 | EFFECT | ED-EDIT | src/documentLayout/pagination-slices.ts | 64 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-360 | EFFECT | ED-EDIT | src/documentLayout/pagination-slices.ts | 94 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-051, BR-PRV-DATA-002-RB-ED-ED-EDIT-051 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-slices.ts | 272 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-034 | RB | ED-EDIT | src/documentLayout/resources.ts | 3 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-036 | RB | ED-EDIT | src/documentLayout/semantics.ts | 625 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-038, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-038 | QUERY | ED-EDIT, PRV-VIEW | src/documentLayout/tocNavigation.ts | 20 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-115, BR-ED-DATA-003-DATA-ED-ED-EDIT-115 | DATA | ED-EDIT | src/docxEngine/commentsPatch.ts | 59 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-112, BR-ED-DATA-003-RB-ED-ED-EDIT-112 | RB | ED-EDIT | src/docxEngine/documentThemes.ts | 65 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104 | RB | ED-EDIT | src/docxEngine/docxToPmJson.ts | 1515 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-108, BR-ED-DATA-003-RB-ED-ED-EDIT-108 | RB | ED-EDIT | src/docxEngine/headerFooterPatch.ts | 112 |
| BR-PRV-DATA-001-QUERY-ED-ED-EDIT-102, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-102, BR-ED-DATA-003-QUERY-ED-ED-EDIT-102 | QUERY | ED-EDIT | src/docxEngine/index.ts | 169 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-109, BR-ED-DATA-003-RB-ED-ED-EDIT-109 | RB | ED-EDIT | src/docxEngine/notesPatch.ts | 98 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105 | RB | ED-EDIT | src/docxEngine/pmToDocxPatch.ts | 2895 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-085, BR-ED-DATA-003-DATA-DOC-DOC-CONVERT-085 | DATA | DOC-CONVERT, ED-EDIT | src/docxEngine/section.ts | 467 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-153, BR-ED-DATA-003-DATA-ED-ED-EDIT-153 | DATA | ED-EDIT | src/docxEngine/styleCascadeResolver.ts | 4 |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-106, BR-ED-DATA-003-RB-ED-ED-EDIT-106 | RB | ED-EDIT | src/docxEngine/styleRegistry.ts | 148 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-007-EFFECT-ED-ED-EDIT-138 | EFFECT | ED-EDIT | src/docxUde/blockAndObjectOps.ts | 42 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-142, BR-DOC-DATA-002-DATA-ED-ED-EDIT-142 | DATA | ED-EDIT | src/docxUde/linter.ts | 7 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-141, BR-ED-DATA-003-DATA-ED-ED-EDIT-141 | DATA | ED-EDIT | src/docxUde/projector.ts | 9 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-140, BR-ED-DATA-003-DATA-ED-ED-EDIT-140 | DATA | ED-EDIT | src/docxUde/queryEngine.ts | 8 |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-144, BR-ED-DATA-003-DATA-ED-ED-EDIT-144 | DATA | ED-EDIT | src/docxUde/schema.ts | 7 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-139, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-139 | EFFECT | ED-EDIT | src/docxUde/sideDomains.ts | 19 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-137, BR-ED-DATA-007-DATA-ED-ED-EDIT-137 | DATA | ED-EDIT | src/docxUde/styleCascade.ts | 5 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-021, BR-ED-DATA-003-QUERY-ED-ED-EDIT-021 | QUERY | ED-EDIT | src/services/edImageOps.ts | 624 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-022, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-022, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-022 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 653 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-023, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-023, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-023 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 694 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-025, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-025, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-025 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 785 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-428 | QUERY | ED-EDIT | src/services/edObjectCommands.ts | 14 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-464 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 29 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-465 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 56 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-466 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 72 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-467 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 88 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-468 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 121 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-469 | EFFECT | ED-EDIT | src/services/edObjectCommands.ts | 172 |
| BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044 | EFFECT | ED-EDIT | src/services/edService.ts | 1042 |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-310, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-310 | EFFECT | ED-EDIT, DE-DIFF | src/services/edService.ts | 1613 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-436 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 159 |
| BR-ED-DATA-003-API-ED-ED-EDIT-360 | API | ED-EDIT | src/services/edUdeBridge.ts | 260 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-450 | QUERY | ED-EDIT | src/services/edVisualRender.ts | 167 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-497 | EFFECT | ED-EDIT | src/services/edVisualRender.ts | 181 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-451 | QUERY | ED-EDIT | src/services/edVisualRender.ts | 196 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-498 | EFFECT | ED-EDIT | src/services/edVisualRender.ts | 212 |
| BR-ED-DATA-003-API-ED-ED-EDIT-364 | API | ED-EDIT | src/services/edVisualRender.ts | 356 |
| BR-ED-DATA-003-API-ED-ED-EDIT-367 | API | ED-EDIT | src/services/fontService.ts | 22 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-525 | EFFECT | ED-EDIT | src/services/fontService.ts | 38 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-409 | RB | ED-EDIT | src/store/pptxNavStore.ts | 65 |

#### BR-ED-DATA-003 term_ref: TERM-DOC-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122 | RB | ED-EDIT | src/components/ed/PptxEditor.tsx | 199 |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-120, BR-ED-DATA-003-DATA-ED-ED-EDIT-120 | DATA | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 47 |

#### BR-ED-DATA-003 term_ref: TERM-DOC-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-130, BR-ED-DATA-003-DATA-ED-ED-EDIT-130 | DATA | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 54 |

#### BR-ED-DATA-003 term_ref: TERM-ED-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-RB-ED-ED-DECOR-093 | RB | ED-DECOR | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 27 |

#### BR-ED-DATA-003 term_ref: TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-RB-ED-ED-EDIT-026 | RB | ED-EDIT | src/services/docService.ts | 364 |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-026 | EFFECT | ED-EDIT | src/services/docService.ts | 383 |
| BR-ED-DATA-001-QUERY-ED-ED-EDIT-024, BR-ED-DATA-003-QUERY-ED-ED-EDIT-024 | QUERY | ED-EDIT | src/services/edImageOps.ts | 251 |
| BR-AG-DATA-001-QUERY-AG-AG-TOOL-011, BR-ED-DATA-003-QUERY-AG-AG-TOOL-011 | QUERY | AG-TOOL | src-tauri/src/ag/blocks.rs | 373 |

#### BR-ED-DATA-003 term_ref: TERM-ED-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-311 | DATA | ED-EDIT | src/components/ed/extensions/verticalTextLayout.ts | 2 |

#### BR-ED-DATA-003 term_ref: TERM-ED-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-320 | EFFECT | ED-EDIT | src/components/ed/MultiPageSpreadView.tsx | 2 |

#### BR-ED-DATA-003 term_ref: TERM-ED-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-315 | EFFECT | ED-EDIT | src/components/ed/captionHelper.ts | 5 |

#### BR-ED-DATA-003 term_ref: TERM-ED-016

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-DATA-ED-ED-EDIT-110, BR-ED-DATA-003-DATA-ED-ED-EDIT-110 | DATA | ED-EDIT | src/docxEngine/v2SessionStore.ts | 119 |

#### BR-ED-DATA-003 term_ref: TERM-ED-018

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-043 | QUERY | ED-EDIT | src/components/ed/extensions/Pagination.ts | 377 |

#### BR-ED-DATA-003 term_ref: TERM-SYS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-006-RB-ED-ED-EDIT-027, BR-ED-DATA-003-RB-ED-ED-EDIT-027 | RB | ED-EDIT | src/services/edImageOps.ts | 279 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-022, BR-ED-DATA-003-GUARD-AG-AG-TOOL-022 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 2007 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-004, BR-ED-DATA-001-GUARD-AG-AG-TOOL-004, BR-ED-DATA-003-GUARD-AG-AG-TOOL-004 | GUARD | AG-TOOL | src-tauri/src/ag/edit_image_runtime.rs | 8 |

#### BR-ED-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-454 | QUERY | ED-EDIT | src/components/ed/CommentsPanel.tsx | 97 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-501 | EFFECT | ED-EDIT | src/components/ed/CommentsPanel.tsx | 172 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-502 | EFFECT | ED-EDIT | src/components/ed/CommentsPanel.tsx | 227 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-415 | QUERY | ED-EDIT | src/components/ed/Editor.tsx | 954 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-416 | QUERY | ED-EDIT | src/components/ed/Editor.tsx | 1020 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-531 | EFFECT | ED-EDIT | src/components/ed/HorizontalRuler.tsx | 49 |
| BR-ED-DATA-004-RB-ED-ED-EDIT-387 | RB | ED-EDIT | src/components/ed/ObjectFloatingToolbar.tsx | 64 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-457 | EFFECT | ED-EDIT | src/components/ed/OutlinePanel.tsx | 78 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-426 | QUERY | ED-EDIT | src/components/ed/OutlinePanel.tsx | 240 |
| BR-ED-DATA-004-RB-ED-ED-EDIT-358 | RB | ED-EDIT | src/components/ed/OutlinePanel.tsx | 282 |
| BR-ED-DATA-004-RB-ED-ED-EDIT-392 | RB | ED-EDIT | src/components/ed/RulerChrome.tsx | 31 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-506 | EFFECT | ED-EDIT | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 94 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-507 | EFFECT | ED-EDIT | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 106 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-508 | EFFECT | ED-EDIT | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 118 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-457 | QUERY | ED-EDIT | src/components/ed/extensions/AiQueueAnchorsExtension.ts | 131 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-458 | EFFECT | ED-EDIT | src/components/ed/extensions/SelectionPersistExtension.ts | 68 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-459 | EFFECT | ED-EDIT | src/components/ed/extensions/SelectionPersistExtension.ts | 81 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-460 | EFFECT | ED-EDIT | src/components/ed/extensions/SelectionPersistExtension.ts | 99 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-461 | EFFECT | ED-EDIT | src/components/ed/extensions/SelectionPersistExtension.ts | 113 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-462 | EFFECT | ED-EDIT | src/components/ed/extensions/SelectionPersistExtension.ts | 134 |
| BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-001-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-004-DATA-DOC-DOC-CONVERT-080 | DATA | DOC-CONVERT, ED-EDIT | src/docxEngine/blockAnchors.ts | 2 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-381 | QUERY | ED-EDIT | src/services/edLocate.ts | 451 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-389 | QUERY | ED-EDIT | src/services/edLocate.ts | 483 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-390 | QUERY | ED-EDIT | src/services/edLocate.ts | 497 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-391 | QUERY | ED-EDIT | src/services/edLocate.ts | 511 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-379 | QUERY | ED-EDIT | src/services/edLocate.ts | 677 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-380 | QUERY | ED-EDIT | src/services/edLocate.ts | 699 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-393 | QUERY | ED-EDIT | src/services/edLocate.ts | 745 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-394 | QUERY | ED-EDIT | src/services/edLocate.ts | 759 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-403 | EFFECT | ED-EDIT | src/services/edLocate.ts | 811 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-404 | EFFECT | ED-EDIT | src/services/edLocate.ts | 877 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-395 | QUERY | ED-EDIT | src/services/edLocate.ts | 892 |
| BR-ED-DATA-004-EFFECT-ED-ED-EDIT-405 | EFFECT | ED-EDIT | src/services/edLocate.ts | 911 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-396 | QUERY | ED-EDIT | src/services/edLocate.ts | 925 |
| BR-ED-DATA-004-RB-ED-ED-EDIT-380 | RB | ED-EDIT | src/store/outlineStore.ts | 81 |

#### BR-ED-DATA-004 term_ref: TERM-ED-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-010 | QUERY | ED-EDIT | src/services/edLocate.ts | 422 |

#### BR-ED-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-005-RB-ED-ED-EDIT-365 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 707 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-366 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 741 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-367 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 775 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-368 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 793 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-369 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 972 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-359 | RB | ED-EDIT | src/components/ed/EditorToolbar.tsx | 1118 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-397 | RB | ED-EDIT | src/components/ed/RibbonContextualTabs.tsx | 4024 |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-535 | EFFECT | ED-EDIT | src/components/ed/assistAdoption.ts | 30 |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015, BR-ED-DATA-005-GUARD-ED-ED-EDIT-015, BR-ED-DATA-009-GUARD-ED-ED-EDIT-015 | GUARD | ED-EDIT | src/components/ed/markdown/markdownCodec.ts | 352 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-374 | RB | ED-EDIT | src/components/ed/sheet/sheetToolbarParts.tsx | 63 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-375 | RB | ED-EDIT | src/components/ed/sheet/sheetToolbarParts.tsx | 102 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-376 | RB | ED-EDIT | src/components/ed/sheet/sheetToolbarParts.tsx | 126 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-377 | RB | ED-EDIT | src/components/ed/sheet/sheetToolbarParts.tsx | 264 |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-527 | EFFECT | ED-EDIT | src/docxUde/spanOps.ts | 401 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-419 | QUERY | ED-EDIT | src/services/edBlockOps.ts | 176 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-427 | QUERY | ED-EDIT | src/services/edStyleOps.ts | 401 |
| BR-ED-DATA-005-EFFECT-ED-ED-EDIT-463 | EFFECT | ED-EDIT | src/services/edStyleOps.ts | 418 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-431 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 119 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-432 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 132 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-433 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 145 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-434 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 216 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-435 | QUERY | ED-EDIT | src/services/edUdeBridge.ts | 234 |

#### BR-ED-DATA-005 term_ref: TERM-ED-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-005-RB-ED-ED-EDIT-008 | RB | ED-EDIT | src/services/edStyleOps.ts | 334 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-009 | QUERY | ED-EDIT | src-tauri/src/ag/blocks.rs | 1218 |

#### BR-ED-DATA-005 term_ref: TERM-SYS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-021, BR-ED-DATA-005-GUARD-AG-AG-TOOL-021 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 1637 |

#### BR-ED-DATA-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-006-DATA-ED-ED-EDIT-014, BR-ED-DATA-009-DATA-ED-ED-EDIT-014 | DATA | ED-EDIT | src/components/ed/markdown/markdownCodec.ts | 224 |
| BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012 | RB | ED-EDIT | src/services/edService.ts | 708 |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-016, BR-ED-DATA-006-GUARD-ED-ED-EDIT-016 | GUARD | ED-EDIT | src/services/edService.ts | 960 |

#### BR-ED-DATA-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-499 | EFFECT | ED-EDIT | src/components/ed/ObjectPropertiesPanel.tsx | 78 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-453 | QUERY | ED-EDIT | src/components/ed/ObjectPropertiesPanel.tsx | 160 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-500 | EFFECT | ED-EDIT | src/components/ed/ObjectPropertiesPanel.tsx | 188 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-363 | RB | ED-EDIT | src/components/ed/ObjectPropertiesPanel.tsx | 258 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-103, BR-ED-DATA-007-DATA-ED-ED-EDIT-103 | DATA | ED-EDIT | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | 230 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-383 | RB | ED-EDIT | src/components/ed/sheet/SheetRibbon.tsx | 39 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-404 | RB | ED-EDIT | src/components/ed/sheet/hooks/useSheetPointerMachine.ts | 143 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-405 | RB | ED-EDIT | src/components/ed/sheet/overlays/CellInlineEditor.tsx | 29 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-407 | RB | ED-EDIT | src/components/ed/sheet/ribbon/SheetRibbonContext.tsx | 31 |
| BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104 | RB | ED-EDIT | src/docxEngine/docxToPmJson.ts | 1515 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-007-EFFECT-ED-ED-EDIT-138 | EFFECT | ED-EDIT | src/docxUde/blockAndObjectOps.ts | 42 |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-137, BR-ED-DATA-007-DATA-ED-ED-EDIT-137 | DATA | ED-EDIT | src/docxUde/styleCascade.ts | 5 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-524 | EFFECT | ED-EDIT | src/services/edHeadlessPm.ts | 276 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-407 | QUERY | ED-EDIT | src/services/edTableActions.ts | 59 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-415 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 113 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-416 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 133 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-417 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 155 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-418 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 176 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-408 | QUERY | ED-EDIT | src/services/edTableActions.ts | 225 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-419 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 246 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-420 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 285 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-421 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 318 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-409 | QUERY | ED-EDIT | src/services/edTableActions.ts | 386 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-422 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 432 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-423 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 634 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-410 | QUERY | ED-EDIT | src/services/edTableActions.ts | 658 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-424 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 680 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-411 | QUERY | ED-EDIT | src/services/edTableActions.ts | 729 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-425 | EFFECT | ED-EDIT | src/services/edTableActions.ts | 776 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-510 | EFFECT | ED-EDIT | src/services/edTableCommands.ts | 51 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-511 | EFFECT | ED-EDIT | src/services/edTableCommands.ts | 65 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-429 | QUERY | ED-EDIT | src/services/edTableOps.ts | 265 |
| BR-ED-DATA-007-QUERY-ED-ED-EDIT-430 | QUERY | ED-EDIT | src/services/edTableOps.ts | 279 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-470 | EFFECT | ED-EDIT | src/services/edTableOps.ts | 546 |

#### BR-ED-DATA-007 term_ref: TERM-ED-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-002, BR-ED-DATA-007-DATA-ED-ED-EDIT-002 | DATA | ED-EDIT | src/components/ed/extensions/TableIdExtension.ts | 18 |

#### BR-ED-DATA-007 term_ref: TERM-ED-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-007-RB-ED-ED-EDIT-019 | RB | ED-EDIT | src/components/ed/TableMoveControls.tsx | 78 |
| BR-ED-DATA-007-DATA-ED-ED-EDIT-018 | DATA | ED-EDIT | src/components/ed/extensions/TableCellShading.ts | 61 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-018 | RB | ED-EDIT, DE-DIFF | src/services/edTableOps.ts | 457 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-014 | EFFECT | ED-EDIT, DE-DIFF | src/services/edTableOps.ts | 505 |
| BR-ED-DATA-007-GUARD-AG-AG-TOOL-018 | GUARD | AG-TOOL, DE-DIFF, ED-EDIT | src-tauri/src/ag/edit_table_runtime.rs | 8 |

#### BR-ED-DATA-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-008-DATA-AG-AG-TURN-041, BR-ED-DATA-008-DATA-AG-AG-TURN-041, BR-SYS-DATA-008-DATA-AG-AG-TURN-041 | DATA | AG-TURN | src/services/agContextCollector.ts | 134 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-045, BR-ED-DATA-008-EFFECT-ED-ED-EDIT-045 | EFFECT | ED-EDIT | src/services/edService.ts | 1224 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-042, BR-ED-DATA-008-GUARD-AG-AG-TURN-042, BR-SYS-DATA-008-GUARD-AG-AG-TURN-042 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 544 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### BR-ED-DATA-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-006-DATA-ED-ED-EDIT-014, BR-ED-DATA-009-DATA-ED-ED-EDIT-014 | DATA | ED-EDIT | src/components/ed/markdown/markdownCodec.ts | 224 |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015, BR-ED-DATA-005-GUARD-ED-ED-EDIT-015, BR-ED-DATA-009-GUARD-ED-ED-EDIT-015 | GUARD | ED-EDIT | src/components/ed/markdown/markdownCodec.ts | 352 |

#### BR-ED-DATA-009 term_ref: TERM-ED-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-009-DATA-ED-ED-EDIT-026 | DATA | ED-EDIT | src/components/ed/extensions/EmbeddedComponent.ts | 50 |

#### BR-ED-DATA-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170 | EFFECT | ED-EDIT, PRV-VIEW | src/components/ed/HtmlCanvasEditor.tsx | 84 |
| BR-ED-DATA-010-RB-ED-ED-EDIT-393 | RB | ED-EDIT | src/components/ed/HtmlCanvasEditor.tsx | 145 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-174 | EFFECT | ED-EDIT | src/components/ed/html/HtmlFindReplaceBar.tsx | 5 |
| BR-ED-DATA-010-RB-ED-ED-EDIT-352 | RB | ED-EDIT | src/components/ed/html/HtmlFindReplaceBar.tsx | 27 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-175 | EFFECT | ED-EDIT | src/components/ed/html/HtmlInlinePrompt.tsx | 4 |
| BR-ED-DATA-010-RB-ED-ED-EDIT-353 | RB | ED-EDIT | src/components/ed/html/HtmlInlinePrompt.tsx | 24 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-171 | EFFECT | ED-EDIT, PRV-VIEW | src/components/ed/html/HtmlRibbon.tsx | 19 |
| BR-ED-DATA-010-RB-ED-ED-EDIT-381 | RB | ED-EDIT | src/components/ed/html/HtmlRibbon.tsx | 127 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-176 | DATA | ED-EDIT | src/components/ed/html/htmlExport.ts | 5 |
| BR-ED-DATA-010-API-ED-ED-EDIT-368 | API | ED-EDIT | src/components/ed/html/htmlExport.ts | 162 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-173 | QUERY | ED-EDIT | src/components/ed/html/htmlSourceSync.ts | 5 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-166 | EFFECT | ED-EDIT | src/htmlUde/codePane.tsx | 13 |
| BR-ED-DATA-010-RB-ED-ED-EDIT-355 | RB | ED-EDIT | src/htmlUde/codePane.tsx | 41 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-172 | DATA | ED-EDIT | src/htmlUde/envelope.ts | 6 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-530 | EFFECT | ED-EDIT | src/htmlUde/envelope.ts | 66 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-468 | QUERY | ED-EDIT | src/htmlUde/envelope.ts | 103 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-165 | DATA | ED-EDIT | src/htmlUde/index.ts | 2 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167 | DATA | ED-EDIT, PRV-VIEW | src/htmlUde/inspectorRuntime.ts | 16 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-438 | QUERY | ED-EDIT | src/htmlUde/inspectorRuntime.ts | 453 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-472 | EFFECT | ED-EDIT | src/htmlUde/inspectorRuntime.ts | 493 |
| BR-ED-DATA-010-API-ED-ED-EDIT-361 | API | ED-EDIT | src/htmlUde/inspectorRuntime.ts | 837 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-169 | DATA | ED-EDIT | src/htmlUde/officePresets.ts | 5 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-163, BR-CORE-STATE-001-DATA-ED-ED-EDIT-163 | DATA | ED-EDIT | src/htmlUde/ops.ts | 17 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-533 | EFFECT | ED-EDIT | src/htmlUde/ops.ts | 393 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-534 | EFFECT | ED-EDIT | src/htmlUde/ops.ts | 414 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-162 | DATA | ED-EDIT | src/htmlUde/parseMap.ts | 5 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-164 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 34 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-426 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 94 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-427 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 110 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-428 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 130 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-438 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 571 |
| BR-ED-DATA-010-API-ED-ED-EDIT-352 | API | ED-EDIT | src/htmlUde/sessionStore.ts | 685 |
| BR-ED-DATA-010-API-ED-ED-EDIT-353 | API | ED-EDIT | src/htmlUde/sessionStore.ts | 736 |
| BR-ED-DATA-010-API-ED-ED-EDIT-354 | API | ED-EDIT | src/htmlUde/sessionStore.ts | 761 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-160, BR-CORE-STATE-001-DATA-ED-ED-EDIT-160 | DATA | ED-EDIT | src/htmlUde/types.ts | 2 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-161 | DATA | ED-EDIT | src/htmlUde/vault.ts | 9 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-464 | QUERY | ED-EDIT | src/htmlUde/vault.ts | 71 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-522 | EFFECT | ED-EDIT | src/htmlUde/vault.ts | 153 |
| BR-ED-DATA-010-API-ED-ED-EDIT-168, BR-AG-DATA-018-API-ED-ED-EDIT-168 | API | ED-EDIT, AG-TURN | src/services/edHtmlUdeBridge.ts | 20 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-465 | QUERY | ED-EDIT | src/services/edHtmlUdeBridge.ts | 205 |
| BR-ED-DATA-010-QUERY-ED-ED-EDIT-466 | QUERY | ED-EDIT | src/services/edHtmlUdeBridge.ts | 273 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-523 | EFFECT | ED-EDIT | src/services/edHtmlUdeBridge.ts | 523 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013 | EFFECT | ED-EDIT | src/services/edService.ts | 873 |

#### BR-ED-DATA-011

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 271 |
| BR-DOC-DATA-004-RB-ED-ED-EDIT-354, BR-ED-DATA-011-RB-ED-ED-EDIT-354, BR-DE-DATA-004-RB-ED-ED-EDIT-354 | RB | ED-EDIT | src/components/ed/SheetEditor.tsx | 298 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-384 | RB | ED-EDIT | src/components/ed/sheet/SheetTabBar.tsx | 33 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-340 | RB | ED-EDIT | src/components/ed/sheet/hooks/useSheetClipboard.ts | 36 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-342 | RB | ED-EDIT | src/components/ed/sheet/hooks/useSheetDataActions.ts | 76 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-341 | RB | ED-EDIT | src/components/ed/sheet/hooks/useSheetKeyboard.ts | 59 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-343 | RB | ED-EDIT | src/components/ed/sheet/hooks/useSheetViewport.ts | 36 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-406 | RB | ED-EDIT | src/components/ed/sheet/overlays/SheetDiffOverlay.tsx | 21 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-392 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 92 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-391 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 161 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-373 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 188 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-372 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 200 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-371 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 223 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-390 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 235 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-389 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 249 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-388 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 263 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-387 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 282 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-386 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 299 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-370 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 317 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-385 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 329 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-384 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 348 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-383 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 367 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-382 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 387 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-381 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 408 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-380 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 425 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-369 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 467 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-368 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 501 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-379 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 535 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-378 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 570 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-367 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 589 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-377 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 622 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-366 | QUERY | ED-EDIT | src/docxEngine/v2SessionStore.ts | 637 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-376 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 651 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-375 | EFFECT | ED-EDIT | src/docxEngine/v2SessionStore.ts | 675 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-429 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 151 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-430 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 166 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-412 | QUERY | ED-EDIT | src/htmlUde/sessionStore.ts | 241 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-431 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 254 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-432 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 319 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-413 | QUERY | ED-EDIT | src/htmlUde/sessionStore.ts | 415 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-414 | QUERY | ED-EDIT | src/htmlUde/sessionStore.ts | 428 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-433 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 441 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-434 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 463 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-437 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 551 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-439 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 631 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-440 | EFFECT | ED-EDIT | src/htmlUde/sessionStore.ts | 646 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-377 | QUERY | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 76 |
| BR-ED-DATA-011-API-ED-ED-EDIT-344 | API | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 104 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-454 | EFFECT | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 132 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-455 | EFFECT | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 146 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-423 | QUERY | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 162 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-424 | QUERY | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 179 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-456 | EFFECT | ED-EDIT | src/pptxEngine/v2SessionStore.ts | 194 |
| BR-ED-DATA-011-API-ED-ED-EDIT-347 | API | ED-EDIT | src/services/edService.ts | 283 |
| BR-ED-DATA-011-API-ED-ED-EDIT-348 | API | ED-EDIT | src/services/edService.ts | 309 |
| BR-ED-DATA-011-API-ED-ED-EDIT-349 | API | ED-EDIT | src/services/edService.ts | 323 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-405 | QUERY | ED-EDIT | src/services/edService.ts | 361 |
| BR-ED-DATA-011-API-ED-ED-EDIT-350 | API | ED-EDIT | src/services/edService.ts | 509 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-406 | QUERY | ED-EDIT | src/services/edService.ts | 521 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-411 | EFFECT | ED-EDIT | src/services/edService.ts | 1731 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-412 | EFFECT | ED-EDIT | src/services/edService.ts | 1776 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-413 | EFFECT | ED-EDIT | src/services/edService.ts | 1804 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-409 | EFFECT | ED-EDIT | src/services/edSessionAdapter.ts | 167 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-399 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 180 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-400 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 193 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-401 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 206 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-402 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 225 |
| BR-ED-DATA-011-API-ED-ED-EDIT-301 | API | ED-EDIT | src/services/xlsxService.ts | 383 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-385 | QUERY | ED-EDIT | src/services/xlsxService.ts | 406 |
| BR-ED-DATA-011-API-ED-ED-EDIT-323 | API | ED-EDIT | src/services/xlsxService.ts | 432 |
| BR-ED-DATA-011-API-ED-ED-EDIT-335 | API | ED-EDIT | src/services/xlsxService.ts | 458 |
| BR-ED-DATA-011-API-ED-ED-EDIT-333 | API | ED-EDIT | src/services/xlsxService.ts | 483 |
| BR-ED-DATA-011-API-ED-ED-EDIT-334 | API | ED-EDIT | src/services/xlsxService.ts | 501 |
| BR-ED-DATA-011-API-ED-ED-EDIT-324 | API | ED-EDIT | src/services/xlsxService.ts | 523 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-386 | QUERY | ED-EDIT | src/services/xlsxService.ts | 536 |
| BR-ED-DATA-011-API-ED-ED-EDIT-302 | API | ED-EDIT | src/services/xlsxService.ts | 556 |
| BR-ED-DATA-011-API-ED-ED-EDIT-336 | API | ED-EDIT | src/services/xlsxService.ts | 573 |
| BR-ED-DATA-011-API-ED-ED-EDIT-337 | API | ED-EDIT | src/services/xlsxService.ts | 585 |
| BR-ED-DATA-011-API-ED-ED-EDIT-303 | API | ED-EDIT | src/services/xlsxService.ts | 597 |
| BR-ED-DATA-011-API-ED-ED-EDIT-338 | API | ED-EDIT | src/services/xlsxService.ts | 612 |
| BR-ED-DATA-011-API-ED-ED-EDIT-304 | API | ED-EDIT | src/services/xlsxService.ts | 651 |
| BR-ED-DATA-011-API-ED-ED-EDIT-339 | API | ED-EDIT | src/services/xlsxService.ts | 677 |
| BR-ED-DATA-011-API-ED-ED-EDIT-305 | API | ED-EDIT | src/services/xlsxService.ts | 701 |
| BR-ED-DATA-011-API-ED-ED-EDIT-308 | API | ED-EDIT | src/services/xlsxService.ts | 722 |
| BR-ED-DATA-011-API-ED-ED-EDIT-340 | API | ED-EDIT | src/services/xlsxService.ts | 749 |
| BR-ED-DATA-011-API-ED-ED-EDIT-309 | API | ED-EDIT | src/services/xlsxService.ts | 765 |
| BR-ED-DATA-011-API-ED-ED-EDIT-341 | API | ED-EDIT | src/services/xlsxService.ts | 783 |
| BR-ED-DATA-011-API-ED-ED-EDIT-342 | API | ED-EDIT | src/services/xlsxService.ts | 795 |
| BR-ED-DATA-011-API-ED-ED-EDIT-343 | API | ED-EDIT | src/services/xlsxService.ts | 811 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-378 | QUERY | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 83 |
| BR-ED-DATA-011-API-ED-ED-EDIT-345 | API | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 98 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-451 | EFFECT | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 125 |
| BR-ED-DATA-011-API-ED-ED-EDIT-359 | API | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 149 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-452 | EFFECT | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 177 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-453 | EFFECT | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 191 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-421 | QUERY | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 207 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-422 | QUERY | ED-EDIT | src/xlsxEngine/v2SessionStore.ts | 224 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-345 | QUERY | ED-EDIT | src-tauri/src/ed/xlsx_session/base_read.rs | 24 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-346 | QUERY | ED-EDIT | src-tauri/src/ed/xlsx_session/base_read.rs | 50 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-302 | QUERY | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 15 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-321 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 515 |
| BR-ED-DATA-011-RB-ED-ED-EDIT-345 | RB | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 530 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-330 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 1349 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-331 | QUERY | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 1566 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-332 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/data_ops.rs | 2168 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/layout_structure.rs | 47 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-307 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/layout_structure.rs | 303 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-308 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/layout_structure.rs | 471 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-309 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/layout_structure.rs | 913 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-344 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/recalc.rs | 593 |
| BR-ED-DATA-011-QUERY-ED-ED-EDIT-322 | QUERY | ED-EDIT | src-tauri/src/ed/xlsx_session/recalc.rs | 908 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/session_core.rs | 14 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-305 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/session_core.rs | 203 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-303 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/tx_journal.rs | 14 |
| BR-ED-DATA-011-EFFECT-ED-ED-EDIT-304 | EFFECT | ED-EDIT | src-tauri/src/ed/xlsx_session/tx_journal.rs | 387 |

#### BR-ED-DATA-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-012-EFFECT-ED-ED-EDIT-121 | EFFECT | ED-EDIT | src/components/ed/Editor.tsx | 1895 |
| BR-ED-DATA-012-IO-ED-ED-EDIT-120 | IO | ED-EDIT | src/store/edViewPrefsStore.ts | 385 |

#### BR-ED-DATA-012 term_ref: TERM-ED-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-012-DATA-ED-ED-EDIT-314 | DATA | ED-EDIT | src/components/ed/docEncryption.ts | 2 |

#### BR-ED-DATA-012 term_ref: TERM-ED-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-012-EFFECT-ED-ED-EDIT-319 | EFFECT | ED-EDIT | src/components/ed/DocLockOverlay.tsx | 6 |

#### BR-ED-DATA-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-013-DATA-ED-ED-EDIT-354 | DATA | ED-EDIT | src/components/ed/PlainTextEditor.tsx | 43 |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-351 | QUERY | ED-EDIT | src/components/ed/PlainTextEditor.tsx | 77 |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-352 | QUERY | ED-EDIT | src/components/ed/PlainTextEditor.tsx | 95 |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-353 | QUERY | ED-EDIT | src/components/ed/PlainTextEditor.tsx | 108 |
| BR-ED-DATA-013-QUERY-ED-ED-EDIT-357 | QUERY | ED-EDIT | src/components/ed/PlainTextEditor.tsx | 182 |
| BR-ED-DATA-013-RB-ED-ED-EDIT-348, BR-ED-STATE-003-RB-ED-ED-EDIT-348, BR-DE-DATA-001-RB-ED-ED-EDIT-348 | RB | ED-EDIT, DE-DIFF | src/components/ed/PlainTextEditor.tsx | 224 |
| BR-ED-DATA-013-EFFECT-ED-ED-EDIT-356 | EFFECT | ED-EDIT | src/services/edLocate.ts | 142 |

#### BR-ED-DATA-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-014-EFFECT-ED-ED-EDIT-473 | EFFECT | ED-EDIT | src/docxUde/catalogRegistry.ts | 104 |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-439 | QUERY | ED-EDIT | src/docxUde/catalogRegistry.ts | 121 |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-440 | QUERY | ED-EDIT | src/docxUde/catalogRegistry.ts | 161 |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-441 | QUERY | ED-EDIT | src/docxUde/catalogRegistry.ts | 179 |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-442 | QUERY | ED-EDIT | src/docxUde/catalogRegistry.ts | 192 |
| BR-ED-DATA-014-QUERY-ED-ED-EDIT-443 | QUERY | ED-EDIT | src/docxUde/catalogRegistry.ts | 205 |
| BR-ED-DATA-014-API-ED-ED-EDIT-362 | API | ED-EDIT | src/docxUde/catalogRegistry.ts | 234 |

#### BR-ED-DATA-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-482 | EFFECT | ED-EDIT | src/components/ed/Editor.tsx | 721 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-483 | EFFECT | ED-EDIT | src/components/ed/Editor.tsx | 785 |
| BR-ED-DATA-015-QUERY-ED-ED-EDIT-444 | QUERY | ED-EDIT | src/components/ed/pasteOptions.ts | 68 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-474 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 82 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-475 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 124 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-476 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 137 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-477 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 161 |
| BR-ED-DATA-015-QUERY-ED-ED-EDIT-445 | QUERY | ED-EDIT | src/components/ed/pasteOptions.ts | 177 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-478 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 190 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-479 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 205 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-480 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 326 |
| BR-ED-DATA-015-EFFECT-ED-ED-EDIT-481 | EFFECT | ED-EDIT | src/components/ed/pasteOptions.ts | 342 |

#### BR-ED-DATA-016

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-016-QUERY-ED-ED-EDIT-446 | QUERY | ED-EDIT | src/components/ed/captionHelper.ts | 102 |
| BR-ED-DATA-016-QUERY-ED-ED-EDIT-447 | QUERY | ED-EDIT | src/components/ed/captionHelper.ts | 143 |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-484 | EFFECT | ED-EDIT | src/components/ed/captionHelper.ts | 198 |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-485 | EFFECT | ED-EDIT | src/components/ed/captionHelper.ts | 277 |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-486 | EFFECT | ED-EDIT | src/components/ed/captionHelper.ts | 354 |
| BR-ED-DATA-016-EFFECT-ED-ED-EDIT-487 | EFFECT | ED-EDIT | src/components/ed/captionHelper.ts | 383 |

#### BR-ED-DATA-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-017-RB-ED-ED-EDIT-360 | RB | ED-EDIT | src/components/ed/pptx/SlideshowOverlay.tsx | 552 |
| BR-ED-DATA-017-QUERY-ED-ED-EDIT-448 | QUERY | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 471 |
| BR-ED-DATA-017-API-ED-ED-EDIT-363 | API | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 554 |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-488 | EFFECT | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 612 |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-489 | EFFECT | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 635 |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-490 | EFFECT | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 650 |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-491 | EFFECT | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 665 |
| BR-ED-DATA-017-EFFECT-ED-ED-EDIT-492 | EFFECT | ED-EDIT | src/components/ed/pptx/pptxExport.ts | 680 |

#### BR-ED-DATA-018

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-018-QUERY-ED-ED-EDIT-449 | QUERY | ED-EDIT | src/sheet/export/SheetVisualExport.ts | 188 |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-494 | EFFECT | ED-EDIT | src/sheet/export/SheetVisualExport.ts | 218 |
| BR-ED-DATA-018-RB-ED-ED-EDIT-362 | RB | ED-EDIT | src/sheet/model/LayoutIndex.ts | 31 |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-493 | EFFECT | ED-EDIT | src/sheet/model/TileCache.ts | 34 |
| BR-ED-DATA-018-RB-ED-ED-EDIT-361 | RB | ED-EDIT | src/sheet/model/TileCache.ts | 58 |
| BR-ED-DATA-018-EFFECT-ED-ED-EDIT-495 | EFFECT | ED-EDIT | src/sheet/renderer/GridCanvasRenderer.ts | 136 |

#### BR-ED-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-001-RB-ED-ED-EDIT-385 | RB | ED-EDIT | src/components/ed/EditorStatusBar.tsx | 45 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-536 | EFFECT | ED-EDIT | src/components/ed/editorComposeGuard.ts | 27 |
| BR-SYS-DATA-012-GUARD-ED-ED-EDIT-347, BR-ED-STATE-001-GUARD-ED-ED-EDIT-347 | GUARD | ED-EDIT | src/components/ed/editorHostRegistry.ts | 99 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-022, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-022, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-022 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 653 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-023, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-023, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-023 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 694 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-516 | EFFECT | ED-EDIT | src/services/edRichDocDiffRuntime.ts | 52 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-517 | EFFECT | ED-EDIT | src/services/edRichDocDiffRuntime.ts | 168 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-518 | EFFECT | ED-EDIT | src/services/edRichDocDiffRuntime.ts | 188 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-519 | EFFECT | ED-EDIT | src/services/edRichDocDiffRuntime.ts | 223 |
| BR-ED-STATE-001-RB-ED-ED-EDIT-002 | RB | ED-EDIT | src/store/edStore.ts | 328 |

#### BR-ED-STATE-001 term_ref: TERM-ED-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-012 | EFFECT | ED-EDIT | src/services/edLocate.ts | 580 |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-011 | EFFECT | ED-EDIT | src/services/edLocate.ts | 620 |

#### BR-ED-STATE-001 term_ref: TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-EFFECT-ED-ED-EDIT-020, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-020 | EFFECT | ED-EDIT | src/components/ed/extensions/ResizableImage.ts | 289 |
| BR-ED-DATA-001-EFFECT-ED-ED-EDIT-025, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-025, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-025 | EFFECT | ED-EDIT | src/services/edImageOps.ts | 785 |

#### BR-ED-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-002-EFFECT-ED-ED-DECOR-520 | EFFECT | ED-DECOR | src/components/ed/extensions/DiffDecorationExtension.ts | 26 |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-460 | QUERY | ED-DECOR | src/components/ed/extensions/DiffDecorationExtension.ts | 84 |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-461 | QUERY | ED-DECOR | src/components/ed/extensions/DiffDecorationExtension.ts | 108 |
| BR-ED-STATE-002-EFFECT-ED-ED-DECOR-521 | EFFECT | ED-DECOR | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 37 |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-462 | QUERY | ED-DECOR | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 56 |
| BR-ED-STATE-002-QUERY-ED-ED-DECOR-463 | QUERY | ED-DECOR | src/components/ed/extensions/UnsavedChangesDecorationExtension.ts | 113 |

#### BR-ED-STATE-002 term_ref: TERM-ED-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-002-RB-ED-ED-DECOR-001 | RB | ED-DECOR | src/components/ed/extensions/DiffDecorationExtension.ts | 179 |

#### BR-ED-STATE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-RB-ED-ED-EDIT-356, BR-ED-STATE-003-RB-ED-ED-EDIT-356 | RB | ED-EDIT | src/components/ed/Editor.tsx | 1102 |
| BR-ED-DATA-013-RB-ED-ED-EDIT-348, BR-ED-STATE-003-RB-ED-ED-EDIT-348, BR-DE-DATA-001-RB-ED-ED-EDIT-348 | RB | ED-EDIT, DE-DIFF | src/components/ed/PlainTextEditor.tsx | 224 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-355 | EFFECT | ED-EDIT | src/services/edLocate.ts | 93 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-394 | EFFECT | ED-EDIT | src/services/edLocate.ts | 124 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-395 | EFFECT | ED-EDIT | src/services/edLocate.ts | 155 |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-382 | QUERY | ED-EDIT | src/services/edLocate.ts | 170 |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-383 | QUERY | ED-EDIT | src/services/edLocate.ts | 182 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-396 | EFFECT | ED-EDIT | src/services/edLocate.ts | 635 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013 | EFFECT | ED-EDIT | src/services/edService.ts | 873 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-045, BR-ED-DATA-008-EFFECT-ED-ED-EDIT-045 | EFFECT | ED-EDIT | src/services/edService.ts | 1224 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-414 | EFFECT | ED-EDIT | src/services/edService.ts | 1828 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-406 | EFFECT | ED-EDIT | src/services/edSessionAdapter.ts | 52 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-407 | EFFECT | ED-EDIT | src/services/edSessionAdapter.ts | 66 |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-397 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 82 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-408 | EFFECT | ED-EDIT | src/services/edSessionAdapter.ts | 142 |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-403 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 244 |
| BR-ED-STATE-003-QUERY-ED-ED-EDIT-404 | QUERY | ED-EDIT | src/services/edSessionAdapter.ts | 258 |
| BR-ED-STATE-003-EFFECT-ED-ED-EDIT-410 | EFFECT | ED-EDIT | src/services/edSessionAdapter.ts | 278 |

#### BR-ED-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015, BR-ED-DATA-005-GUARD-ED-ED-EDIT-015, BR-ED-DATA-009-GUARD-ED-ED-EDIT-015 | GUARD | ED-EDIT | src/components/ed/markdown/markdownCodec.ts | 352 |
| BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-016, BR-ED-DATA-006-GUARD-ED-ED-EDIT-016 | GUARD | ED-EDIT | src/services/edService.ts | 960 |

#### BR-ENT-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-113 | EFFECT | CLOUD-INVOKE | src-tauri/src/ent/byok.rs | 95 |
| BR-ENT-DATA-001-QUERY-ENT-CLOUD-INVOKE-005 | QUERY | CLOUD-INVOKE | src-tauri/src/ent/byok.rs | 156 |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-114 | EFFECT | CLOUD-INVOKE | src-tauri/src/ent/byok.rs | 204 |
| BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-115 | EFFECT | CLOUD-INVOKE | src-tauri/src/ent/byok.rs | 243 |

#### BR-ENT-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ENT-DATA-002-RB-ENT-CLOUD-GATE-005 | RB | CLOUD-GATE | src/components/settings/BillingSettingsView.tsx | 153 |
| BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-006 | QUERY | CLOUD-GATE | src/services/entService.ts | 23 |
| BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-004 | QUERY | CLOUD-GATE | src-tauri/src/ent/commands.rs | 50 |
| BR-ENT-DATA-002-GUARD-ENT-CLOUD-GATE-001 | GUARD | CLOUD-GATE | src-tauri/src/ent/usage.rs | 34 |

#### BR-ENT-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ENT-DATA-003-QUERY-ENT-CLOUD-INVOKE-007 | QUERY | CLOUD-INVOKE | src/services/entService.ts | 36 |
| BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-116 | EFFECT | CLOUD-INVOKE | src/services/entService.ts | 49 |
| BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-117 | EFFECT | CLOUD-INVOKE | src/services/entService.ts | 82 |

#### BR-ENT-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-001 | RB | CLOUD-INVOKE | src-tauri/src/ent/gateway/gate.rs | 164 |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-004 | RB | CLOUD-INVOKE | src-tauri/src/ent/gateway/stream.rs | 253 |
| BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-002 | RB | CLOUD-INVOKE | src-tauri/src/ent/gateway/stream.rs | 492 |

#### BR-ENT-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ENT-VERIFY-001-GUARD-AG-AG-TURN-101, BR-AG-DATA-002-GUARD-AG-AG-TURN-101 | GUARD | AG-TURN | src-tauri/src/ag/turn_loop_budget.rs | 445 |
| BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-002 | GUARD | CLOUD-GATE | src-tauri/src/ent/gateway/gate.rs | 194 |
| BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-003 | GUARD | CLOUD-GATE | src-tauri/src/ent/gateway/gate.rs | 410 |

#### BR-KB-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-KB-DATA-001-EFFECT-KB-KB-RETRIEVE-001 | EFFECT | KB-RETRIEVE | src-tauri/src/kb/store.rs | 141 |
| BR-KB-DATA-001-QUERY-KB-KB-RETRIEVE-002 | QUERY | KB-RETRIEVE | src-tauri/src/kb/store.rs | 234 |
| BR-KB-DATA-001-EFFECT-KB-KB-RETRIEVE-002 | EFFECT | KB-RETRIEVE | src-tauri/src/kb/store.rs | 256 |

#### BR-KB-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-KB-DATA-002-QUERY-KB-KB-RETRIEVE-001 | QUERY | KB-RETRIEVE | src-tauri/src/kb/retrieve.rs | 201 |

#### BR-KB-DATA-002 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-KB-DATA-002-QUERY-AG-AG-TOOL-105 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 19 |

#### BR-PCG-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | PCG-GENERATE | scripts/generate_function_ledger.mjs | 14 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-004 | RB | PCG-GENERATE | scripts/generate_function_tree.mjs | 22 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | PCG-GENERATE | scripts/generate_product_capability_atlas.mjs | 11 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-003 | RB | PCG-GENERATE | scripts/seed_function_audit.mjs | 28 |

#### BR-PCG-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | PCG-GENERATE | scripts/generate_function_ledger.mjs | 14 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-004 | RB | PCG-GENERATE | scripts/generate_function_tree.mjs | 22 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-001, BR-PCG-STATE-001-RB-PCG-PCG-GENERATE-001 | RB | PCG-GENERATE | scripts/generate_product_capability_atlas.mjs | 11 |
| BR-PCG-DATA-001-RB-PCG-PCG-GENERATE-003 | RB | PCG-GENERATE | scripts/seed_function_audit.mjs | 28 |

#### BR-PCG-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PCG-VERIFY-001-RB-PCG-PCG-AUDIT-001, BR-PCG-VERIFY-002-RB-PCG-PCG-AUDIT-001 | RB | PCG-AUDIT | scripts/audit_product_capability.mjs | 5 |

#### BR-PCG-VERIFY-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PCG-VERIFY-001-RB-PCG-PCG-AUDIT-001, BR-PCG-VERIFY-002-RB-PCG-PCG-AUDIT-001 | RB | PCG-AUDIT | scripts/audit_product_capability.mjs | 5 |

#### BR-PRV-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-005, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-005 | RB | PRV-VIEW | src/components/prv/DocxPreview.tsx | 1322 |
| BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003 | GUARD | PRV-VIEW | src/components/prv/PrvPanel.tsx | 223 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004 | RB | PRV-VIEW | src/components/prv/PrvToolbar.tsx | 181 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-098 | RB | PRV-VIEW | src/components/prv/TablePreview.tsx | 92 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-040, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-040 | RB | PRV-VIEW | src/components/prv/docxEngineBridge.ts | 201 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-095, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-095 | RB | PRV-VIEW | src/components/prv/docxParseOffThread.ts | 88 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-043, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-043 | RB | PRV-VIEW | src/components/prv/pptx-parser/parse.ts | 171 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-041, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-041 | RB | PRV-VIEW | src/components/prv/pptxEngineBridge.ts | 381 |
| BR-PRV-DATA-001-QUERY-ED-ED-EDIT-102, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-102, BR-ED-DATA-003-QUERY-ED-ED-EDIT-102 | QUERY | ED-EDIT | src/docxEngine/index.ts | 169 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-042, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-042 | RB | PRV-VIEW | src/docxEngine/parse.ts | 268 |
| BR-PRV-DATA-001-API-PRV-PRV-VIEW-023 | API | PRV-VIEW | src/services/tableData.ts | 102 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-102 | RB | PRV-VIEW | src/store/docxPreviewNavStore.ts | 50 |

#### BR-PRV-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-005, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-005 | RB | PRV-VIEW | src/components/prv/DocxPreview.tsx | 1322 |
| BR-PRV-DATA-002-QUERY-PRV-PRV-VIEW-001 | QUERY | PRV-VIEW | src/components/prv/DocxPreview.tsx | 1389 |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-097 | RB | PRV-VIEW | src/components/prv/DocxPreview.tsx | 1422 |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-099 | RB | PRV-VIEW | src/components/prv/PptxPreview.tsx | 80 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004 | RB | PRV-VIEW | src/components/prv/PrvToolbar.tsx | 181 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-040, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-040 | RB | PRV-VIEW | src/components/prv/docxEngineBridge.ts | 201 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-004 | EFFECT | PRV-VIEW | src/components/prv/docxEngineBridge.ts | 342 |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-022 | API | PRV-VIEW | src/components/prv/docxEngineBridge.ts | 358 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-095, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-095 | RB | PRV-VIEW | src/components/prv/docxParseOffThread.ts | 88 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-007 | EFFECT | PRV-VIEW | src/components/prv/pptx-parser/embedded-fonts.ts | 72 |
| BR-PRV-DATA-002-QUERY-PRV-PRV-VIEW-002 | QUERY | PRV-VIEW | src/components/prv/pptx-parser/notes.ts | 88 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-005 | EFFECT | PRV-VIEW | src/components/prv/pptx-parser/notes.ts | 138 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-006 | EFFECT | PRV-VIEW | src/components/prv/pptx-parser/notes.ts | 181 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-043, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-043 | RB | PRV-VIEW | src/components/prv/pptx-parser/parse.ts | 171 |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-101 | RB | PRV-VIEW | src/components/prv/pptx-parser/zip.ts | 53 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-041, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-041 | RB | PRV-VIEW | src/components/prv/pptxEngineBridge.ts | 381 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-003 | EFFECT | PRV-VIEW | src/components/prv/pptxEngineBridge.ts | 430 |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-020 | API | PRV-VIEW | src/components/prv/pptxEngineBridge.ts | 475 |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-021 | API | PRV-VIEW | src/components/prv/pptxEngineBridge.ts | 551 |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-032 | IO | PRV-VIEW | src/documentLayout/embeddedFonts.ts | 6 |
| BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-001 | EFFECT | PRV-VIEW | src/documentLayout/embeddedFonts.ts | 48 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-039, BR-PRV-DATA-002-RB-ED-ED-EDIT-039 | RB | ED-EDIT | src/documentLayout/engine.ts | 177 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-052, BR-PRV-DATA-002-RB-ED-ED-EDIT-052 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-lines.ts | 30 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-053, BR-PRV-DATA-002-RB-ED-ED-EDIT-053 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-measure.ts | 32 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-050, BR-PRV-DATA-002-RB-ED-ED-EDIT-050 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-sections.ts | 16 |
| BR-ED-DATA-003-RB-ED-ED-EDIT-051, BR-PRV-DATA-002-RB-ED-ED-EDIT-051 | RB | ED-EDIT, PRV-VIEW | src/documentLayout/pagination-slices.ts | 272 |
| BR-PRV-DATA-002-RB-PRV-PRV-VIEW-031 | RB | PRV-VIEW | src/documentLayout/previewAdapter.ts | 143 |
| BR-ED-DATA-003-QUERY-ED-ED-EDIT-038, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-038 | QUERY | ED-EDIT, PRV-VIEW | src/documentLayout/tocNavigation.ts | 20 |
| BR-PRV-DATA-001-QUERY-ED-ED-EDIT-102, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-102, BR-ED-DATA-003-QUERY-ED-ED-EDIT-102 | QUERY | ED-EDIT | src/docxEngine/index.ts | 169 |
| BR-PRV-DATA-001-RB-PRV-PRV-VIEW-042, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-042 | RB | PRV-VIEW | src/docxEngine/parse.ts | 268 |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-017 | API | PRV-VIEW | src/services/prvService.ts | 16 |
| BR-PRV-DATA-002-API-PRV-PRV-VIEW-015 | API | PRV-VIEW | src/services/prvService.ts | 196 |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-004 | IO | PRV-VIEW | src-tauri/src/doc/table_preview.rs | 48 |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001 | IO | PRV-VIEW | src-tauri/src/prv/mod.rs | 77 |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-002 | IO | PRV-VIEW | src-tauri/src/prv/mod.rs | 108 |
| BR-PRV-DATA-002-IO-PRV-PRV-VIEW-003 | IO | PRV-VIEW | src-tauri/src/prv/mod.rs | 643 |

#### BR-PRV-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PRV-DATA-003-RB-PRV-PRV-VIEW-100 | RB | PRV-VIEW | src/components/prv/EmbeddedComponentPreview.tsx | 23 |
| BR-PRV-DATA-003-API-PRV-PRV-VIEW-016 | API | PRV-VIEW | src/services/prvService.ts | 209 |
| BR-PRV-DATA-003-API-PRV-PRV-VIEW-019 | API | PRV-VIEW | src/services/prvService.ts | 223 |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-015 | IO | PRV-VIEW | src-tauri/src/prv/routes.rs | 424 |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-017, BR-PRV-DATA-004-IO-PRV-PRV-VIEW-017 | IO | PRV-VIEW | src-tauri/src/prv/routes.rs | 696 |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-016 | IO | PRV-VIEW | src-tauri/src/prv/routes.rs | 996 |

#### BR-PRV-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170 | EFFECT | ED-EDIT, PRV-VIEW | src/components/ed/HtmlCanvasEditor.tsx | 84 |
| BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-171 | EFFECT | ED-EDIT, PRV-VIEW | src/components/ed/html/HtmlRibbon.tsx | 19 |
| BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167 | DATA | ED-EDIT, PRV-VIEW | src/htmlUde/inspectorRuntime.ts | 16 |
| BR-PRV-DATA-004-IO-PRV-PRV-VIEW-019 | IO | PRV-VIEW | src/services/prvService.ts | 251 |
| BR-PRV-DATA-004-RB-PRV-PRV-VIEW-096 | RB | PRV-VIEW | src/services/prvService.ts | 266 |
| BR-PRV-DATA-004-IO-PRV-PRV-VIEW-018 | IO | PRV-VIEW | src-tauri/src/prv/routes.rs | 656 |
| BR-PRV-DATA-003-IO-PRV-PRV-VIEW-017, BR-PRV-DATA-004-IO-PRV-PRV-VIEW-017 | IO | PRV-VIEW | src-tauri/src/prv/routes.rs | 696 |

#### BR-PRV-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PRV-DATA-005-API-PRV-PRV-VIEW-018 | API | PRV-VIEW | src/services/prvService.ts | 127 |
| BR-PRV-DATA-005-API-PRV-PRV-VIEW-014 | API | PRV-VIEW | src/services/prvService.ts | 150 |
| BR-PRV-DATA-005-EFFECT-PRV-PRV-VIEW-002 | EFFECT | PRV-VIEW | src/services/prvService.ts | 173 |
| BR-PRV-DATA-005-IO-PRV-PRV-VIEW-010 | IO | PRV-VIEW | src-tauri/src/prv/epub.rs | 523 |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-011 | RB | PRV-VIEW | src-tauri/src/prv/mod.rs | 240 |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-012 | RB | PRV-VIEW | src-tauri/src/prv/mod.rs | 276 |
| BR-PRV-DATA-005-RB-PRV-PRV-VIEW-013 | RB | PRV-VIEW | src-tauri/src/prv/routes.rs | 163 |

#### BR-PRV-DATA-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-103 | RB | PRV-VIEW | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 8 |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-104 | RB | PRV-VIEW | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 19 |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-105 | RB | PRV-VIEW | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 49 |
| BR-PRV-DATA-006-RB-PRV-PRV-VIEW-106 | RB | PRV-VIEW | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | 93 |

#### BR-REF-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-001-GUARD-REF-REF-INJECT-003 | GUARD | REF-INJECT | src-tauri/src/reference/resolve.rs | 34 |

#### BR-REF-DATA-001 term_ref: TERM-REF-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-001-API-REF-REF-INJECT-001 | API | REF-INJECT | src-tauri/src/reference/routes.rs | 75 |
| BR-REF-DATA-001-API-REF-REF-INJECT-002 | API | REF-INJECT | src-tauri/src/reference/routes.rs | 112 |

#### BR-REF-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-002-EFFECT-REF-REF-INJECT-007 | EFFECT | REF-INJECT | src/services/referencePayload.ts | 584 |
| BR-REF-DATA-002-QUERY-REF-REF-INJECT-001 | QUERY | REF-INJECT | src/services/referencePayload.ts | 597 |
| BR-REF-DATA-002-DATA-REF-REF-INJECT-001 | DATA | REF-INJECT | src-tauri/src/reference/inject.rs | 75 |
| BR-REF-DATA-002-API-REF-REF-INJECT-004, BR-REF-VERIFY-001-API-REF-REF-INJECT-004 | API | REF-INJECT | src-tauri/src/reference/routes.rs | 187 |

#### BR-REF-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-006, BR-SYS-DATA-002-DATA-REF-REF-INJECT-006 | DATA | REF-INJECT | src/services/referencePayload.ts | 2 |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-002, BR-REF-VERIFY-001-DATA-REF-REF-INJECT-002, BR-SYS-DATA-007-DATA-REF-REF-INJECT-002 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 182 |

#### BR-REF-DATA-003 term_ref: TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-005 | DATA | REF-INJECT | src/services/referenceDrag.ts | 2 |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-004 | GUARD | REF-INJECT | src/services/referenceDrag.ts | 118 |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-005 | GUARD | REF-INJECT | src/services/referenceDrag.ts | 141 |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-006 | GUARD | REF-INJECT | src/services/referencePayload.ts | 186 |
| BR-REF-DATA-003-GUARD-REF-REF-INJECT-007 | GUARD | REF-INJECT | src/services/referencePayload.ts | 255 |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-003 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 36 |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-004 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 322 |

#### BR-REF-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-004 | EFFECT | REF-INJECT | src/services/referencePayload.ts | 399 |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-005 | EFFECT | REF-INJECT | src/services/referencePayload.ts | 411 |
| BR-REF-DATA-004-EFFECT-REF-REF-INJECT-006 | EFFECT | REF-INJECT | src/services/referencePayload.ts | 423 |

#### BR-REF-DATA-004 term_ref: TERM-REF-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-004-DATA-AG-REF-INJECT-033 | DATA | REF-INJECT | src/components/ag/Composer.tsx | 95 |
| BR-REF-DATA-004-RB-REF-REF-INJECT-001 | RB | REF-INJECT | src/services/referencePayload.ts | 674 |

#### BR-REF-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-010 | EFFECT | REF-INJECT | src/services/referenceDrag.ts | 57 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-011 | EFFECT | REF-INJECT | src/services/referenceDrag.ts | 191 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-012 | EFFECT | REF-INJECT | src/services/referenceDrag.ts | 206 |
| BR-REF-DATA-005-API-REF-REF-INJECT-007 | API | REF-INJECT | src/services/referencePayloadAttachments.ts | 112 |
| BR-REF-DATA-005-API-REF-REF-INJECT-008 | API | REF-INJECT | src/services/referencePayloadAttachments.ts | 146 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-008 | EFFECT | REF-INJECT | src/services/referencePayloadAttachments.ts | 168 |
| BR-REF-DATA-005-QUERY-REF-REF-INJECT-002 | QUERY | REF-INJECT | src/services/referencePayloadAttachments.ts | 190 |
| BR-REF-DATA-005-API-REF-REF-INJECT-009 | API | REF-INJECT | src/services/referencePayloadAttachments.ts | 268 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-009 | EFFECT | REF-INJECT | src/services/referencePayloadAttachments.ts | 301 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-001, BR-SYS-DATA-011-EFFECT-REF-REF-INJECT-001 | EFFECT | REF-INJECT | src-tauri/src/ag/attachments.rs | 213 |

#### BR-REF-DATA-005 term_ref: TERM-REF-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-003 | EFFECT | REF-INJECT | src/services/referencePayloadAttachments.ts | 2 |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-002 | EFFECT | REF-INJECT | src-tauri/src/ag/attachments.rs | 400 |
| BR-REF-DATA-005-QUERY-REF-REF-INJECT-004 | QUERY | REF-INJECT | src-tauri/src/ag/attachments.rs | 665 |
| BR-REF-DATA-005-API-REF-REF-INJECT-005 | API | REF-INJECT | src-tauri/src/ag/screen_capture.rs | 389 |
| BR-REF-DATA-005-API-REF-REF-INJECT-006 | API | REF-INJECT | src-tauri/src/ag/screen_capture.rs | 486 |

#### BR-REF-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-002, BR-REF-VERIFY-001-DATA-REF-REF-INJECT-002, BR-SYS-DATA-007-DATA-REF-REF-INJECT-002 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 182 |
| BR-REF-VERIFY-001-GUARD-REF-REF-INJECT-001 | GUARD | REF-INJECT | src-tauri/src/reference/inject.rs | 14 |

#### BR-REF-VERIFY-001 term_ref: TERM-REF-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-VERIFY-001-API-REF-REF-INJECT-003 | API | REF-INJECT | src-tauri/src/reference/routes.rs | 159 |

#### BR-REF-VERIFY-001 term_ref: TERM-REF-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-002-API-REF-REF-INJECT-004, BR-REF-VERIFY-001-API-REF-REF-INJECT-004 | API | REF-INJECT | src-tauri/src/reference/routes.rs | 187 |

#### BR-REF-VERIFY-001 term_ref: TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-VERIFY-001-GUARD-REF-REF-INJECT-002 | GUARD | REF-INJECT | src-tauri/src/reference/context.rs | 71 |

#### BR-SYS-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-001-GUARD-SYS-CLOUD-GATE-001, BR-SYS-DATA-001-GUARD-SYS-CLOUD-GATE-001 | GUARD | CLOUD-GATE, CLOUD-INVOKE | src-tauri/src/session/mod.rs | 76 |

#### BR-SYS-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001 | DATA | DATA-MIGRATE | src-tauri/src/types/mod.rs | 9 |

#### BR-SYS-DATA-002 term_ref: TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-006, BR-SYS-DATA-002-DATA-REF-REF-INJECT-006 | DATA | REF-INJECT | src/services/referencePayload.ts | 2 |

#### BR-SYS-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-078 | QUERY | AG-TURN | src/services/agentFloatBridge.ts | 154 |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-079 | QUERY | AG-TURN | src/services/agentFloatBridge.ts | 167 |
| BR-SYS-DATA-003-QUERY-AG-AG-TURN-080 | QUERY | AG-TURN | src/services/agentFloatBridge.ts | 183 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-007 | API | IPC-CALL | src/services/agentFloatBridge.ts | 195 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-011 | API | IPC-CALL | src/services/agentFloatBridge.ts | 211 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-012 | API | IPC-CALL | src/services/agentFloatBridge.ts | 230 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-013 | API | IPC-CALL | src/services/agentFloatBridge.ts | 243 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-014 | API | IPC-CALL | src/services/agentFloatBridge.ts | 256 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-015 | API | IPC-CALL | src/services/agentFloatBridge.ts | 277 |
| BR-SYS-DATA-003-API-AG-AG-TURN-012 | API | AG-TURN | src/services/agentFloatBridge.ts | 305 |
| BR-SYS-DATA-003-EFFECT-AG-AG-TURN-124 | EFFECT | AG-TURN | src/services/agentFloatBridge.ts | 535 |
| BR-SYS-DATA-003-EFFECT-AG-AG-TURN-125 | EFFECT | AG-TURN | src/services/agentFloatBridge.ts | 673 |
| BR-SYS-DATA-003-DATA-SYS-IPC-CALL-007 | DATA | IPC-CALL | src/services/binderEvents.ts | 2 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-006, BR-SYS-OBS-002-API-SYS-IPC-CALL-006 | API | IPC-CALL | src/services/ipcClient.ts | 117 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-008 | API | IPC-CALL | src-tauri/src/ipc/agent_float.rs | 657 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-001 | API | IPC-CALL | src-tauri/src/ipc/mod.rs | 383 |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-005 | API | IPC-CALL | src-tauri/src/lib.rs | 3 |

#### BR-SYS-DATA-003 term_ref: TERM-WS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-002 | API | IPC-CALL | src-tauri/src/lib.rs | 376 |

#### BR-SYS-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-005-EFFECT-DE-DE-DIFF-003 | EFFECT | DE-DIFF | src-tauri/src/de/lifecycle.rs | 157 |
| BR-SYS-DATA-005-EFFECT-DE-DE-DIFF-004 | EFFECT | DE-DIFF | src-tauri/src/de/lifecycle.rs | 180 |

#### BR-SYS-DATA-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-006-RB-ED-ED-EDIT-027, BR-ED-DATA-003-RB-ED-ED-EDIT-027 | RB | ED-EDIT | src/services/edImageOps.ts | 279 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-021, BR-ED-DATA-005-GUARD-AG-AG-TOOL-021 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 1637 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-022, BR-ED-DATA-003-GUARD-AG-AG-TOOL-022 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 2007 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-004, BR-ED-DATA-001-GUARD-AG-AG-TOOL-004, BR-ED-DATA-003-GUARD-AG-AG-TOOL-004 | GUARD | AG-TOOL | src-tauri/src/ag/edit_image_runtime.rs | 8 |

#### BR-SYS-DATA-006 term_ref: TERM-SYS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-001 | DATA | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 609 |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-002 | DATA | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 913 |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-032 | DATA | AG-TURN | src-tauri/src/ag/bdocx_capabilities.rs | 1356 |

#### BR-SYS-DATA-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-RB-WS-AST-MEMORY-028, BR-AST-DATA-003-RB-WS-AST-MEMORY-028, BR-AST-DATA-004-RB-WS-AST-MEMORY-028 | RB | AST-MEMORY | src/components/ws/MemoryPanel.tsx | 62 |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-950, BR-AST-DATA-003-API-AST-AST-MEMORY-950 | API | AST-MEMORY | src/services/astService.ts | 24 |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940 | API | AST-MEMORY, REF-INJECT, IPC-CALL | src-tauri/src/ast/routes.rs | 62 |
| BR-SYS-DATA-007-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-001-QUERY-AST-AST-MEMORY-903, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-903 | QUERY | AST-MEMORY, REF-INJECT | src-tauri/src/ast/store.rs | 81 |

#### BR-SYS-DATA-007 term_ref: TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-002, BR-REF-VERIFY-001-DATA-REF-REF-INJECT-002, BR-SYS-DATA-007-DATA-REF-REF-INJECT-002 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 182 |

#### BR-SYS-DATA-008 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### BR-SYS-DATA-008 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-044, BR-SYS-DATA-008-DATA-AG-AG-TOOL-044 | DATA | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 15 |

#### BR-SYS-DATA-008 term_ref: TERM-AG-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031 | DATA | AG-TURN | src-tauri/src/ag/turn_prompt.rs | 171 |

#### BR-SYS-DATA-008 term_ref: TERM-AG-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-008-DATA-AG-AG-TURN-041, BR-ED-DATA-008-DATA-AG-AG-TURN-041, BR-SYS-DATA-008-DATA-AG-AG-TURN-041 | DATA | AG-TURN | src/services/agContextCollector.ts | 134 |
| BR-AG-DATA-008-DATA-AG-AG-TURN-054, BR-SYS-DATA-008-DATA-AG-AG-TURN-054 | DATA | AG-TURN, AG-TOOL | src/services/agContextCollector.ts | 451 |
| BR-AG-OBS-001-DATA-AG-AG-TOOL-043, BR-AG-DATA-008-DATA-AG-AG-TOOL-043, BR-SYS-DATA-008-DATA-AG-AG-TOOL-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_exec.rs | 281 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-042, BR-ED-DATA-008-GUARD-AG-AG-TURN-042, BR-SYS-DATA-008-GUARD-AG-AG-TURN-042 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 544 |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-052, BR-SYS-DATA-008-GUARD-AG-AG-TURN-052 | GUARD | AG-TURN | src-tauri/src/ag/turn_runtime.rs | 825 |
| BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001 | DATA | DATA-MIGRATE | src-tauri/src/types/mod.rs | 9 |

#### BR-SYS-DATA-008 term_ref: TERM-AG-023

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-QUERY-AG-AG-TURN-048, BR-AG-PERSIST-001-QUERY-AG-AG-TURN-048, BR-SYS-DATA-008-QUERY-AG-AG-TURN-048 | QUERY | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 1116 |

#### BR-SYS-DATA-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-017 | EFFECT | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 181 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-018 | EFFECT | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 196 |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-011 | QUERY | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 210 |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-008 | QUERY | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 241 |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-009 | QUERY | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 261 |
| BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-006 | RB | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 282 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-039 | EFFECT | SYS-UI-BRIDGE | src/services/surfaces/index.ts | 22 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-019 | EFFECT | SYS-UI-BRIDGE | src/services/uiAgentBridge.ts | 147 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-020 | EFFECT | SYS-UI-BRIDGE | src/services/uiAgentBridge.ts | 238 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-022 | EFFECT | SYS-UI-BRIDGE | src/services/uiAgentBridgeEmbodiment.ts | 26 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-021 | EFFECT | SYS-UI-BRIDGE | src/services/uiAgentBridgeUde.ts | 26 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-023 | EFFECT | SYS-UI-BRIDGE | src/services/uiSnapshot.ts | 156 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-024 | EFFECT | SYS-UI-BRIDGE | src/services/uiSnapshot.ts | 171 |
| BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-025 | EFFECT | SYS-UI-BRIDGE | src/services/visualCapture.ts | 58 |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-012 | QUERY | SYS-UI-BRIDGE | src/services/visualCapture.ts | 84 |
| BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-007 | RB | SYS-UI-BRIDGE | src/store/layoutStore.ts | 166 |

#### BR-SYS-DATA-009 term_ref: TERM-AG-024

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-005 | QUERY | SYS-UI-BRIDGE | src/services/uiSnapshot.ts | 318 |

#### BR-SYS-DATA-009 term_ref: TERM-AG-025

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-006 | QUERY | SYS-UI-BRIDGE | src/services/layoutAuditProbe.ts | 279 |

#### BR-SYS-DATA-009 term_ref: TERM-AG-026

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008 | API | SYS-UI-BRIDGE | src/services/visualCapture.ts | 345 |

#### BR-SYS-DATA-009 term_ref: TERM-AG-036

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-007 | QUERY | SYS-UI-BRIDGE | src/services/surfaceRenderContract.ts | 222 |

#### BR-SYS-DATA-009 term_ref: TERM-SYS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-009-DATA-SYS-SYS-UI-BRIDGE-001 | DATA | SYS-UI-BRIDGE | src-tauri/src/ipc/ui_bridge.rs | 57 |

#### BR-SYS-DATA-010 term_ref: TERM-SYS-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-010-DATA-SYS-SYS-ACTION-BUS-001 | DATA | SYS-ACTION-BUS | src-tauri/src/action_engine/spec.rs | 98 |
| BR-SYS-DATA-010-GUARD-SYS-SYS-ACTION-BUS-002 | GUARD | SYS-ACTION-BUS | src-tauri/src/action_engine/spec.rs | 251 |

#### BR-SYS-DATA-010 term_ref: TERM-SYS-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-010-QUERY-SYS-SYS-ACTION-BUS-004 | QUERY | SYS-ACTION-BUS | src-tauri/src/action_engine/registry.rs | 163 |

#### BR-SYS-DATA-011 term_ref: TERM-REF-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-005-EFFECT-REF-REF-INJECT-001, BR-SYS-DATA-011-EFFECT-REF-REF-INJECT-001 | EFFECT | REF-INJECT | src-tauri/src/ag/attachments.rs | 213 |
| BR-SYS-DATA-011-DATA-SYS-REF-INJECT-001 | DATA | REF-INJECT | src-tauri/src/types/mod.rs | 841 |

#### BR-SYS-DATA-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-012-RB-ED-ED-EDIT-346 | RB | ED-EDIT, PRV-VIEW | src/components/ed/editorHostRegistry.ts | 70 |
| BR-SYS-DATA-012-GUARD-ED-ED-EDIT-347, BR-ED-STATE-001-GUARD-ED-ED-EDIT-347 | GUARD | ED-EDIT | src/components/ed/editorHostRegistry.ts | 99 |
| BR-SYS-DATA-012-API-AG-AG-TURN-020 | API | AG-TURN | src/services/agContextCollector.ts | 222 |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-024 | API | PRV-VIEW | src/services/prvService.ts | 54 |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-025 | API | PRV-VIEW | src/services/prvService.ts | 93 |
| BR-SYS-DATA-012-API-PRV-PRV-VIEW-026 | API | PRV-VIEW | src/services/prvService.ts | 106 |
| BR-SYS-DATA-012-DATA-SYS-PRV-VIEW-001 | DATA | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 67 |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-007 | QUERY | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 330 |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-002 | QUERY | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 346 |
| BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-003 | QUERY | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 360 |
| BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-004 | GUARD | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 373 |
| BR-SYS-DATA-012-RB-SYS-PRV-VIEW-005 | RB | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 387 |
| BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-006 | GUARD | PRV-VIEW, ED-EDIT | src/types/fileFormats.ts | 411 |
| BR-SYS-DATA-012-DATA-PRV-PRV-VIEW-007 | DATA | PRV-VIEW | src-tauri/src/prv/mod.rs | 25 |

#### BR-SYS-DATA-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-013-RB-SYS-SYS-UI-BRIDGE-010 | RB | SYS-UI-BRIDGE | src/components/shell/UiSpotlightOverlay.tsx | 55 |
| BR-SYS-DATA-013-QUERY-SYS-SYS-UI-BRIDGE-015 | QUERY | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 110 |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-027 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 122 |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-028 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 135 |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-029 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 160 |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-030 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 178 |
| BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-031 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 224 |

#### BR-SYS-DATA-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-014-RB-ED-ED-EDIT-371 | RB | ED-EDIT | src/store/edViewPrefsStore.ts | 464 |
| BR-SYS-DATA-014-QUERY-ED-ED-EDIT-458 | QUERY | ED-EDIT | src/store/edViewPrefsStore.ts | 523 |
| BR-SYS-DATA-014-EFFECT-ED-ED-EDIT-512 | EFFECT | ED-EDIT | src/store/edViewPrefsStore.ts | 535 |
| BR-SYS-DATA-014-RB-ED-ED-EDIT-372 | RB | ED-EDIT | src/store/edViewPrefsStore.ts | 559 |
| BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-016 | QUERY | SYS-UI-BRIDGE | src/store/themeStore.ts | 86 |
| BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-017 | QUERY | SYS-UI-BRIDGE | src/store/themeStore.ts | 98 |
| BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-032 | EFFECT | SYS-UI-BRIDGE | src/store/themeStore.ts | 110 |
| BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-033 | EFFECT | SYS-UI-BRIDGE | src/store/themeStore.ts | 130 |
| BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-008 | RB | SYS-UI-BRIDGE | src/store/themeStore.ts | 145 |
| BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-009 | RB | SYS-UI-BRIDGE | src/store/themeStore.ts | 157 |

#### BR-SYS-DATA-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-015-API-SYS-IPC-CALL-018 | API | IPC-CALL | src/offscreen/OffscreenRendererApp.tsx | 254 |
| BR-SYS-DATA-015-API-SYS-IPC-CALL-019 | API | IPC-CALL | src/offscreen/OffscreenRendererApp.tsx | 329 |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-018 | QUERY | IPC-CALL | src/services/layoutAuditProbe.ts | 109 |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-019 | QUERY | IPC-CALL | src/services/layoutAuditProbe.ts | 133 |
| BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-020 | QUERY | IPC-CALL | src/services/layoutAuditProbe.ts | 238 |

#### BR-SYS-DATA-016

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-016 | RB | SYS-UI-BRIDGE | src/components/settings/SettingsPlaceholders.tsx | 92 |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-018 | RB | SYS-UI-BRIDGE | src/components/settings/SettingsPlaceholders.tsx | 129 |
| BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-019 | RB | SYS-UI-BRIDGE | src/components/settings/SettingsPlaceholders.tsx | 211 |

#### BR-SYS-DATA-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-126 | RB | SYS-UI-BRIDGE | src/components/shell/CommandPalette.tsx | 69 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-101 | RB | SYS-UI-BRIDGE | src/components/shell/ShortcutHelpDialog.tsx | 27 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-024 | RB | SYS-UI-BRIDGE | src/components/shell/TabStrip.tsx | 29 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-025 | RB | SYS-UI-BRIDGE | src/components/shell/WorkspaceMenu.tsx | 29 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-102 | QUERY | SYS-UI-BRIDGE | src/components/ui/ContextMenu.tsx | 46 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-103 | RB | SYS-UI-BRIDGE | src/components/ui/ContextMenu.tsx | 521 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-104 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 134 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-105 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 149 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-106 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 181 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-107 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 198 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-108 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 212 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-109 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 226 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-110 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 244 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-111 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 262 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-112 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 300 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-113 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 334 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-114 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 355 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-115 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 419 |
| BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-116 | GUARD | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 456 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-117 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 468 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-118 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 499 |
| BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-119 | API | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 518 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-120 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 539 |
| BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-121 | QUERY | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 580 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-122 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 704 |
| BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-123 | GUARD | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 773 |
| BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-124 | API | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 817 |
| BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-125 | EFFECT | SYS-UI-BRIDGE | src/services/commandRegistry.ts | 843 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-022 | RB | SYS-UI-BRIDGE | src/shell/App.tsx | 84 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-023 | RB | SYS-UI-BRIDGE | src/shell/FloatingAgentApp.tsx | 58 |
| BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-026 | RB | SYS-UI-BRIDGE | src/store/tabsStore.ts | 204 |

#### BR-SYS-OBS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-OBS-001-RB-ENT-CLOUD-INVOKE-003 | RB | CLOUD-INVOKE | src-tauri/src/ent/gateway/gate.rs | 55 |
| BR-SYS-OBS-001-DATA-ENT-CLOUD-INVOKE-001 | DATA | CLOUD-INVOKE | src-tauri/src/ent/gateway/gate.rs | 132 |

#### BR-SYS-OBS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-003-API-SYS-IPC-CALL-006, BR-SYS-OBS-002-API-SYS-IPC-CALL-006 | API | IPC-CALL | src/services/ipcClient.ts | 117 |
| BR-SYS-OBS-002-EFFECT-WS-IPC-CALL-304 | EFFECT | IPC-CALL | src/services/workspaceService.ts | 225 |
| BR-SYS-OBS-002-DATA-SYS-IPC-CALL-002 | DATA | IPC-CALL | src-tauri/src/ipc/mod.rs | 20 |

#### BR-SYS-OBS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-OBS-003-EFFECT-SYS-SYS-ACTION-BUS-014 | EFFECT | SYS-ACTION-BUS | src/services/binderEvents.ts | 33 |
| BR-SYS-OBS-003-EFFECT-SYS-SYS-UI-BRIDGE-016 | EFFECT | SYS-UI-BRIDGE | src/services/binderEvents.ts | 52 |

#### BR-SYS-PERSIST-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-PERSIST-001-EFFECT-SYS-DATA-MIGRATE-001 | EFFECT | DATA-MIGRATE | src-tauri/src/db/mod.rs | 683 |

#### BR-SYS-PERSIST-001 term_ref: TERM-AG-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-002, BR-SYS-PERSIST-001-EFFECT-AG-AG-TARGETSET-002 | EFFECT | AG-TURN, AG-TOOL, DATA-MIGRATE | src-tauri/src/ag/target_set.rs | 224 |

#### BR-SYS-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-001-RB-SYS-CLOUD-AUTH-001 | RB | CLOUD-AUTH | src-tauri/src/session/mod.rs | 40 |

#### BR-SYS-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-002-DATA-SYS-IPC-CALL-003 | DATA | IPC-CALL | src-tauri/src/ipc/mod.rs | 82 |

#### BR-SYS-STATE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-003-EFFECT-SYS-IPC-CALL-001 | EFFECT | IPC-CALL | src-tauri/src/sm_events.rs | 48 |

#### BR-SYS-STATE-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-012 | RB | APP-CLOSE | src/components/shell/WorkspaceSaveAll.tsx | 12 |
| BR-SYS-STATE-004-QUERY-SYS-APP-CLOSE-013 | QUERY | APP-CLOSE | src/services/closeService.ts | 81 |
| BR-SYS-STATE-004-API-SYS-APP-CLOSE-016 | API | APP-CLOSE | src/services/closeService.ts | 164 |
| BR-SYS-STATE-004-EFFECT-SYS-APP-CLOSE-026 | EFFECT | APP-CLOSE | src/services/closeService.ts | 204 |
| BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-003 | GUARD | APP-CLOSE | src/shell/App.tsx | 254 |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-013 | RB | APP-CLOSE | src/store/closeStore.ts | 98 |
| BR-SYS-STATE-004-RB-SYS-APP-CLOSE-014 | RB | APP-CLOSE | src/store/tabsStore.ts | 216 |
| BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-004 | GUARD | APP-CLOSE | src-tauri/src/lib.rs | 936 |
| BR-SYS-STATE-004-QUERY-SYS-APP-CLOSE-001 | QUERY | APP-CLOSE | src-tauri/src/workspace/routes.rs | 1557 |
| BR-SYS-STATE-004-EFFECT-SYS-APP-CLOSE-002 | EFFECT | APP-CLOSE | src-tauri/src/workspace/routes.rs | 1630 |

#### BR-SYS-STATE-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-005-EFFECT-SYS-DATA-MIGRATE-002 | EFFECT | DATA-MIGRATE | src-tauri/src/de/lifecycle.rs | 224 |
| BR-SYS-STATE-005-EFFECT-SYS-DATA-MIGRATE-003 | EFFECT | DATA-MIGRATE | src-tauri/src/de/lifecycle.rs | 262 |

#### BR-SYS-STATE-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-006-RB-SYS-APP-CLOSE-011 | RB | APP-CLOSE | src/components/shell/CloseConfirmDialog.tsx | 18 |
| BR-SYS-STATE-006-API-SYS-APP-CLOSE-017 | API | APP-CLOSE | src/services/closeService.ts | 220 |
| BR-SYS-STATE-006-EFFECT-SYS-APP-CLOSE-001 | EFFECT | APP-CLOSE | src/services/closeService.ts | 309 |

#### BR-SYS-STATE-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-058, BR-AG-UI-001-EFFECT-AG-AG-TURN-058 | EFFECT | AG-TURN | src/components/ag/DecisionBar.tsx | 54 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-060 | EFFECT | AG-TURN, IPC-CALL | src/services/agService.ts | 1098 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-067, BR-SYS-STATE-007-QUERY-AG-AG-TURN-067 | QUERY | AG-TURN | src/services/agService.ts | 1550 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-068, BR-SYS-STATE-007-QUERY-AG-AG-TURN-068 | QUERY | AG-TURN, IPC-CALL | src/services/agService.ts | 1589 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-035, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-035, BR-AG-STATE-001-EFFECT-AG-AG-TURN-035 | EFFECT | AG-TURN | src/services/agService.ts | 1906 |
| BR-SYS-STATE-007-EFFECT-SYS-SYS-ACTION-BUS-040 | EFFECT | SYS-ACTION-BUS | src/services/smListeners.ts | 20 |
| BR-SYS-STATE-007-EFFECT-SYS-SYS-ACTION-BUS-041 | EFFECT | SYS-ACTION-BUS | src/services/smListeners.ts | 74 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-059, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-059 | EFFECT | AG-TURN | src/store/agStore.ts | 951 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042 | EFFECT | AG-TURN | src/store/agStore.ts | 1053 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-086, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-086 | EFFECT | AG-TURN | src-tauri/src/ag/cancel_settlement.rs | 8 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TOOL-046, BR-SYS-STATE-007-QUERY-AG-AG-TOOL-046 | QUERY | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 66 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-048, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-048, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-048 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 581 |
| BR-AG-STATE-002-EFFECT-AG-AG-TOOL-046, BR-SYS-STATE-007-EFFECT-AG-AG-TOOL-046, BR-AG-PERSIST-001-EFFECT-AG-AG-TOOL-046 | EFFECT | AG-TOOL, AG-TURN | src-tauri/src/ag/capability_runtime.rs | 663 |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-047, BR-AG-STATE-001-EFFECT-AG-AG-TURN-047, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-047 | EFFECT | AG-TURN | src-tauri/src/ag/task.rs | 1656 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-045, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-045 | GUARD | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 1316 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-AG-STATE-001-RB-AG-AG-TURN-001, BR-SYS-STATE-007-RB-AG-AG-TURN-001 | RB | AG-TURN | src-tauri/src/ag/turn.rs | 112 |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034 | GUARD | AG-TURN | src-tauri/src/ag/turn_control.rs | 131 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-034, BR-AG-STATE-001-EFFECT-AG-AG-TURN-034 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 347 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### BR-SYS-STATE-007 term_ref: TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048 | GUARD | AG-TURN | src-tauri/src/ag/history.rs | 428 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-047, BR-SYS-STATE-007-QUERY-AG-AG-TURN-047 | QUERY | AG-TURN | src-tauri/src/ag/history_routes.rs | 131 |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-036, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-036 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 522 |
| BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019 | API | AG-TURN | src-tauri/src/ag/turn_control.rs | 767 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-045, BR-SYS-STATE-007-QUERY-AG-AG-TURN-045 | QUERY | AG-TURN | src-tauri/src/ag/turn_events.rs | 1061 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### BR-SYS-STATE-007 term_ref: TERM-AG-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-037 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 493 |

#### BR-SYS-STATE-007 term_ref: TERM-AG-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-008-GUARD-AG-AG-TURN-053, BR-SYS-STATE-007-GUARD-AG-AG-TURN-053 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 91 |

#### BR-SYS-STATE-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-API-AG-AG-TURN-008 | API | AG-TURN | src/services/agService.ts | 432 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-120 | EFFECT | AG-TURN | src/services/agService.ts | 485 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-006, BR-AG-DATA-001-EFFECT-AG-AG-TURN-006 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src/services/agService.ts | 982 |
| BR-SYS-STATE-008-API-AG-AG-TURN-009 | API | AG-TURN | src/services/agService.ts | 1333 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-121 | EFFECT | AG-TURN | src/services/agService.ts | 1354 |
| BR-SYS-STATE-008-EFFECT-DE-DE-DIFF-008 | EFFECT | DE-DIFF, ED-EDIT | src/services/deService.ts | 354 |
| BR-SYS-STATE-008-API-DE-DE-DIFF-305 | API | DE-DIFF | src/services/deService.ts | 385 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-032, BR-AG-DATA-001-EFFECT-AG-AG-TURN-032 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 176 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-005, BR-AG-DATA-001-GUARD-AG-AG-TURN-005 | GUARD | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 235 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-006, BR-AG-DATA-001-GUARD-AG-AG-TURN-006 | GUARD | AG-TURN, ED-EDIT | src-tauri/src/ag/task.rs | 353 |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1281 |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1356 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033, BR-AG-STATE-001-EFFECT-AG-AG-TURN-033 | EFFECT | AG-TURN | src-tauri/src/ag/task.rs | 1726 |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | AG-TURN | src-tauri/src/ag/task.rs | 1997 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-103, BR-AG-DATA-003-EFFECT-AG-AG-TURN-103 | EFFECT | AG-TURN | src-tauri/src/ag/task_runtime.rs | 80 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-SYS-STATE-008-GUARD-AG-AG-TOOL-040, BR-WS-STATE-003-GUARD-AG-AG-TOOL-040 | GUARD | AG-TOOL, WS-OPERATION | src-tauri/src/ag/tool_registry.rs | 557 |
| BR-SYS-STATE-008-API-AG-AG-TURN-003, BR-AG-DATA-001-API-AG-AG-TURN-003 | API | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/turn_control.rs | 857 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TOOL-071 | EFFECT | AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 1248 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-114 | DATA | AG-TOOL | src-tauri/src/ag/interaction_tools.rs | 83 |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-321 | DATA | AG-TOOL, AG-TURN | src-tauri/src/ag/plan_tools.rs | 296 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-RB-AG-AG-TOOL-064 | RB | AG-TOOL, AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 847 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-TASK-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 84 |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-004 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1820 |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-003 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1844 |
| BR-SYS-STATE-008-QUERY-AG-AG-TURN-025 | QUERY | AG-TURN | src-tauri/src/ag/task_runtime.rs | 46 |
| BR-SYS-STATE-008-QUERY-AG-AG-TURN-027 | QUERY | AG-TURN | src-tauri/src/ag/task_runtime.rs | 865 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-060 | EFFECT | AG-TURN, IPC-CALL | src/services/agService.ts | 1098 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-059, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-059 | EFFECT | AG-TURN | src/store/agStore.ts | 951 |
| BR-AG-DATA-004-QUERY-AG-AG-TURN-052, BR-SYS-STATE-008-QUERY-AG-AG-TURN-052 | QUERY | AG-TURN, WS-OPERATION | src-tauri/src/ag/task.rs | 1526 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |

#### BR-SYS-STATE-008 term_ref: TERM-AG-022

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042 | EFFECT | AG-TURN | src/store/agStore.ts | 1053 |

#### BR-SYS-STATE-008 term_ref: TERM-DE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | DE-DIFF, ED-EDIT | src/diffCore/coordinator.ts | 6 |

#### BR-SYS-STATE-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-012 | EFFECT | SYS-UI-BRIDGE | src/offscreen/OffscreenRendererApp.tsx | 485 |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-011 | EFFECT | SYS-UI-BRIDGE | src-tauri/src/ipc/offscreen_renderer.rs | 145 |

#### BR-SYS-STATE-009 term_ref: TERM-SYS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007, BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-007 | API | SYS-UI-BRIDGE | src/services/uiAgentBridge.ts | 78 |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-002 | EFFECT | SYS-UI-BRIDGE | src-tauri/src/ipc/ui_bridge.rs | 138 |
| BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-003 | EFFECT | SYS-UI-BRIDGE | src-tauri/src/ipc/ui_bridge.rs | 180 |
| BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-004 | API | SYS-UI-BRIDGE | src-tauri/src/ipc/ui_bridge.rs | 315 |

#### BR-SYS-STATE-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-034 | EFFECT | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 93 |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-035 | EFFECT | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 119 |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-036 | EFFECT | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 150 |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-037 | EFFECT | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 170 |
| BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-038 | EFFECT | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 184 |

#### BR-SYS-STATE-011

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-011-QUERY-SYS-SYS-UI-BRIDGE-021 | QUERY | SYS-UI-BRIDGE | src/components/ui/focusTrap.ts | 48 |
| BR-SYS-STATE-011-EFFECT-SYS-SYS-UI-BRIDGE-042 | EFFECT | SYS-UI-BRIDGE | src/components/ui/focusTrap.ts | 118 |
| BR-SYS-STATE-011-RB-SYS-SYS-UI-BRIDGE-021 | RB | SYS-UI-BRIDGE | src/components/ui/focusTrap.ts | 168 |

#### BR-SYS-VERIFY-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-001-GUARD-SYS-CLOUD-GATE-001, BR-SYS-DATA-001-GUARD-SYS-CLOUD-GATE-001 | GUARD | CLOUD-GATE, CLOUD-INVOKE | src-tauri/src/session/mod.rs | 76 |

#### BR-SYS-VERIFY-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007, BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-007 | API | SYS-UI-BRIDGE | src/services/uiAgentBridge.ts | 78 |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008 | API | SYS-UI-BRIDGE | src/services/visualCapture.ts | 345 |

#### BR-SYS-VERIFY-002 term_ref: TERM-SYS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-002-GUARD-SYS-SYS-UI-BRIDGE-009 | GUARD | SYS-UI-BRIDGE | src/services/uiInteractionLock.ts | 199 |

#### BR-SYS-VERIFY-002 term_ref: TERM-SYS-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-010 | API | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 378 |

#### BR-SYS-VERIFY-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-014 | QUERY | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 265 |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-013 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 316 |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-015 | EFFECT | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 334 |
| BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-010 | QUERY | SYS-UI-BRIDGE | src/services/uiCommandRegistry.ts | 354 |

#### BR-SYS-VERIFY-003 term_ref: TERM-SYS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-007 | IO | SYS-ACTION-BUS | src-tauri/src/action_engine/router.rs | 142 |

#### BR-SYS-VERIFY-003 term_ref: TERM-SYS-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-009 | API | SYS-ACTION-BUS | src/services/uiCommandRegistry.ts | 295 |

#### BR-SYS-VERIFY-003 term_ref: TERM-SYS-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-GUARD-SYS-SYS-ACTION-BUS-003 | GUARD | SYS-ACTION-BUS | src-tauri/src/action_engine/handles.rs | 284 |

#### BR-SYS-VERIFY-003 term_ref: TERM-SYS-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-EFFECT-SYS-SYS-ACTION-BUS-005 | EFFECT | SYS-ACTION-BUS | src-tauri/src/action_engine/registry.rs | 298 |
| BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-006 | IO | SYS-ACTION-BUS | src-tauri/src/action_engine/router.rs | 37 |
| BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-008 | API | SYS-ACTION-BUS | src-tauri/src/lib.rs | 673 |

#### BR-TPL-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-TPL-DATA-001-EFFECT-TPL-TPL-FLOW-001 | EFFECT | TPL-FLOW | src-tauri/src/tpl/template.rs | 43 |
| BR-TPL-DATA-001-QUERY-TPL-TPL-FLOW-001 | QUERY | TPL-FLOW | src-tauri/src/tpl/template.rs | 71 |
| BR-TPL-DATA-001-EFFECT-TPL-TPL-FLOW-002 | EFFECT | TPL-FLOW | src-tauri/src/tpl/template.rs | 91 |

#### BR-TPL-DATA-001 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-106 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 84 |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-107 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 117 |

#### BR-TPL-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-TPL-STATE-001-RB-TPL-TPL-FLOW-001 | RB | TPL-FLOW | src-tauri/src/tpl/workflow.rs | 49 |
| BR-TPL-STATE-001-EFFECT-TPL-TPL-FLOW-003 | EFFECT | TPL-FLOW | src-tauri/src/tpl/workflow.rs | 109 |
| BR-TPL-STATE-001-QUERY-TPL-TPL-FLOW-002 | QUERY | TPL-FLOW | src-tauri/src/tpl/workflow.rs | 138 |

#### BR-WS-DATA-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-001-RB-WS-WS-FS-029 | RB | WS-FS | src/components/ws/FileTree.tsx | 410 |
| BR-WS-DATA-001-RB-WS-WS-FS-030 | RB | WS-FS | src/components/ws/FileTreeNode.tsx | 119 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-007 | QUERY | WS-FS | src/services/wsService.ts | 30 |
| BR-WS-DATA-001-API-WS-WS-FS-307 | API | WS-FS | src/services/wsService.ts | 74 |
| BR-WS-DATA-001-API-WS-WS-FS-308 | API | WS-FS | src/services/wsService.ts | 89 |
| BR-WS-DATA-001-API-WS-WS-FS-309 | API | WS-FS | src/services/wsService.ts | 104 |
| BR-WS-DATA-001-API-WS-WS-FS-310 | API | WS-FS | src/services/wsService.ts | 119 |
| BR-WS-DATA-001-API-WS-WS-FS-311 | API | WS-FS | src/services/wsService.ts | 134 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-008 | QUERY | WS-FS | src/services/wsService.ts | 154 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-010 | QUERY | WS-FS | src/services/wsService.ts | 222 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-011 | QUERY | WS-FS | src/services/wsService.ts | 235 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-012 | QUERY | WS-FS | src/services/wsService.ts | 272 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-013 | QUERY | WS-FS | src/services/wsService.ts | 293 |
| BR-WS-DATA-001-RB-WS-WS-FS-033 | RB | WS-FS | src/store/wsStore.ts | 65 |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-007 | EFFECT | WS-FS | src-tauri/src/workspace/fileops.rs | 100 |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-008 | EFFECT | WS-FS | src-tauri/src/workspace/listing.rs | 154 |
| BR-WS-DATA-001-GUARD-WS-WS-FS-001 | GUARD | WS-FS | src-tauri/src/workspace/mod.rs | 49 |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-003, BR-WS-OBS-001-EFFECT-WS-WS-SAVE-003, BR-WS-DATA-001-EFFECT-WS-WS-SAVE-003 | EFFECT | WS-SAVE | src-tauri/src/workspace/routes.rs | 856 |

#### BR-WS-DATA-001 term_ref: TERM-AG-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |

#### BR-WS-DATA-001 term_ref: TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-QUERY-AG-AG-TOOL-012, BR-AG-DATA-001-QUERY-AG-AG-TOOL-012, BR-WS-DATA-001-QUERY-AG-AG-TOOL-012 | QUERY | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 630 |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-011, BR-WS-DATA-001-GUARD-DOC-DOC-CONVERT-011 | GUARD | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 335 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-015, BR-WS-DATA-001-IO-DOC-DOC-CONVERT-015 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 569 |

#### BR-WS-DATA-001 term_ref: TERM-WS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-001 | EFFECT | WS-FS | src-tauri/src/workspace/fileops.rs | 16 |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-004 | EFFECT | WS-FS | src-tauri/src/workspace/fileops.rs | 43 |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-002 | EFFECT | WS-FS | src-tauri/src/workspace/fileops.rs | 70 |
| BR-WS-DATA-001-EFFECT-WS-WS-FS-003 | EFFECT | WS-FS | src-tauri/src/workspace/fileops.rs | 134 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-002 | QUERY | WS-FS | src-tauri/src/workspace/listing.rs | 557 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-006 | QUERY | WS-FS | src-tauri/src/workspace/listing.rs | 986 |
| BR-WS-DATA-001-QUERY-WS-WS-FS-005 | QUERY | WS-FS | src-tauri/src/workspace/listing.rs | 1107 |

#### BR-WS-DATA-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-002-RB-WS-WS-TIMELINE-031 | RB | WS-TIMELINE | src/components/ws/TimelinePanel.tsx | 89 |
| BR-WS-DATA-002-QUERY-WS-WS-TIMELINE-009 | QUERY | WS-TIMELINE | src/services/wsService.ts | 203 |
| BR-WS-DATA-002-EFFECT-WS-WS-TIMELINE-001 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/timeline.rs | 47 |
| BR-WS-DATA-002-QUERY-WS-WS-TIMELINE-001 | QUERY | WS-TIMELINE | src-tauri/src/workspace/timeline.rs | 91 |
| BR-WS-DATA-002-EFFECT-WS-WS-TIMELINE-002 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/timeline.rs | 190 |

#### BR-WS-DATA-002 term_ref: TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-002-QUERY-AG-AG-TOOL-104 | QUERY | AG-TOOL | src-tauri/src/ag/doc_review_tools.rs | 468 |

#### BR-WS-DATA-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-003, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-003 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 379 |
| BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 578 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001 | API | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2801 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2958 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-002, BR-WS-DATA-003-API-WS-WS-OPERATION-002, BR-WS-OBS-002-API-WS-WS-OPERATION-002 | API | WS-OPERATION | src-tauri/src/workspace/routes.rs | 2012 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

#### BR-WS-DATA-003 term_ref: TERM-WS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-003-QUERY-WS-WS-OPERATION-006, BR-WS-DATA-003-QUERY-WS-WS-OPERATION-006 | QUERY | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2831 |

#### BR-WS-DATA-003 term_ref: TERM-WS-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-001 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 176 |

#### BR-WS-DATA-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-306 | EFFECT | WS-SAVE | src/services/workspaceService.ts | 72 |
| BR-WS-DATA-004-API-WS-WS-SAVE-301 | API | WS-SAVE | src/services/xlsxService.ts | 346 |
| BR-WS-DATA-004-API-WS-WS-SAVE-302 | API | WS-SAVE | src/services/xlsxService.ts | 363 |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-301 | EFFECT | WS-SAVE | src-tauri/src/workspace/listing.rs | 235 |
| BR-WS-DATA-004-API-WS-WS-SAVE-304 | API | WS-SAVE | src-tauri/src/workspace/routes.rs | 1833 |
| BR-WS-DATA-004-API-WS-WS-SAVE-305 | API | WS-SAVE | src-tauri/src/workspace/routes.rs | 1879 |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-302 | EFFECT | WS-SAVE | src-tauri/src/workspace/save.rs | 99 |
| BR-WS-DATA-004-EFFECT-WS-WS-SAVE-303 | EFFECT | WS-SAVE | src-tauri/src/workspace/save.rs | 158 |

#### BR-WS-DATA-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-005-RB-WS-WS-FS-027 | RB | WS-FS | src/components/ws/BookExportDialog.tsx | 20 |
| BR-WS-DATA-005-API-WS-WS-FS-025 | API | WS-FS | src/services/wsServiceBook.ts | 21 |
| BR-WS-DATA-005-API-WS-WS-FS-026 | API | WS-FS | src/services/wsServiceBook.ts | 35 |
| BR-WS-DATA-005-GUARD-WS-WS-FS-020 | GUARD | WS-FS | src-tauri/src/workspace/book.rs | 51 |
| BR-WS-DATA-005-IO-WS-WS-FS-021 | IO | WS-FS | src-tauri/src/workspace/book.rs | 118 |
| BR-WS-DATA-005-IO-WS-WS-FS-022 | IO | WS-FS | src-tauri/src/workspace/book.rs | 143 |
| BR-WS-DATA-005-IO-WS-WS-FS-023 | IO | WS-FS | src-tauri/src/workspace/routes.rs | 802 |
| BR-WS-DATA-005-IO-WS-WS-FS-024 | IO | WS-FS | src-tauri/src/workspace/routes.rs | 817 |

#### BR-WS-OBS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-003, BR-WS-OBS-001-EFFECT-WS-WS-SAVE-003, BR-WS-DATA-001-EFFECT-WS-WS-SAVE-003 | EFFECT | WS-SAVE | src-tauri/src/workspace/routes.rs | 856 |
| BR-WS-OBS-001-RB-WS-WS-FS-001 | RB | WS-FS | src-tauri/src/workspace/routes.rs | 1766 |

#### BR-WS-OBS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |

#### BR-WS-OBS-002 term_ref: TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |

#### BR-WS-OBS-002 term_ref: TERM-WS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001 | API | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2801 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2958 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-002, BR-WS-DATA-003-API-WS-WS-OPERATION-002, BR-WS-OBS-002-API-WS-WS-OPERATION-002 | API | WS-OPERATION | src-tauri/src/workspace/routes.rs | 2012 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

#### BR-WS-PERSIST-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-PERSIST-001-API-WS-WS-SAVE-306 | API | WS-SAVE | src/services/wsService.ts | 46 |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-003, BR-WS-OBS-001-EFFECT-WS-WS-SAVE-003, BR-WS-DATA-001-EFFECT-WS-WS-SAVE-003 | EFFECT | WS-SAVE | src-tauri/src/workspace/routes.rs | 856 |
| BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-001 | EFFECT | WS-SAVE | src-tauri/src/workspace/save.rs | 238 |
| BR-WS-PERSIST-001-RB-WS-WS-SAVE-002 | RB | WS-SAVE | src-tauri/src/workspace/save.rs | 290 |

#### BR-WS-PERSIST-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-005 | EFFECT | DATA-MIGRATE | src/services/workspaceService.ts | 196 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-006 | EFFECT | DATA-MIGRATE | src/services/workspaceService.ts | 299 |
| BR-WS-PERSIST-002-RB-SYS-DATA-MIGRATE-001 | RB | DATA-MIGRATE | src/shell/App.tsx | 32 |
| BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-001 | RB | DATA-MIGRATE | src/shell/Welcome.tsx | 21 |
| BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-002 | RB | DATA-MIGRATE | src/shell/Workbench.tsx | 52 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-004 | EFFECT | DATA-MIGRATE | src/store/workspaceShell.ts | 46 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-001 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 34 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-002 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 77 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-003 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 105 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-007 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 127 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-008 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 156 |
| BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-009 | EFFECT | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 213 |
| BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-001 | QUERY | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 239 |
| BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-002 | QUERY | DATA-MIGRATE | src-tauri/src/workspace/lifecycle.rs | 263 |

#### BR-WS-PERSIST-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |

#### BR-WS-PERSIST-003 term_ref: TERM-WS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-003-RB-WS-WS-OPERATION-001, BR-WS-PERSIST-003-RB-WS-WS-OPERATION-001 | RB | WS-OPERATION | src-tauri/src/workspace/operation.rs | 143 |
| BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-002 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2332 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-008, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-008 | EFFECT | WS-OPERATION, AG-TURN | src-tauri/src/workspace/operation.rs | 3544 |

#### BR-WS-PERSIST-003 term_ref: TERM-WS-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-003, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-003 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 379 |
| BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 578 |

#### BR-WS-STATE-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-001-RB-WS-WS-DIFF-APPLY-001 | RB | WS-DIFF-APPLY | src-tauri/src/workspace/diff_apply.rs | 45 |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-001 | EFFECT | WS-DIFF-APPLY | src-tauri/src/workspace/diff_apply.rs | 76 |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-002 | EFFECT | WS-DIFF-APPLY | src-tauri/src/workspace/diff_apply.rs | 372 |
| BR-WS-STATE-001-EFFECT-WS-WS-DIFF-APPLY-003 | EFFECT | WS-DIFF-APPLY | src-tauri/src/workspace/diff_apply.rs | 445 |
| BR-WS-STATE-001-QUERY-WS-WS-DIFF-APPLY-001 | QUERY | WS-DIFF-APPLY | src-tauri/src/workspace/diff_apply.rs | 524 |

#### BR-WS-STATE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-002-API-WS-WS-TIMELINE-312 | API | WS-TIMELINE | src/services/wsService.ts | 259 |
| BR-WS-STATE-002-QUERY-WS-WS-TIMELINE-002 | QUERY | WS-TIMELINE | src-tauri/src/workspace/timeline.rs | 254 |
| BR-WS-STATE-002-RB-WS-WS-TIMELINE-001 | RB | WS-TIMELINE | src-tauri/src/workspace/timeline.rs | 294 |

#### BR-WS-STATE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-WS-STATE-003-RB-WS-WS-OPERATION-001, BR-WS-PERSIST-003-RB-WS-WS-OPERATION-001 | RB | WS-OPERATION | src-tauri/src/workspace/operation.rs | 143 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001 | API | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2801 |
| BR-WS-STATE-003-QUERY-WS-WS-OPERATION-006, BR-WS-DATA-003-QUERY-WS-WS-OPERATION-006 | QUERY | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2831 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2958 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-008, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-008 | EFFECT | WS-OPERATION, AG-TURN | src-tauri/src/workspace/operation.rs | 3544 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-002, BR-WS-DATA-003-API-WS-WS-OPERATION-002, BR-WS-OBS-002-API-WS-WS-OPERATION-002 | API | WS-OPERATION | src-tauri/src/workspace/routes.rs | 2012 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

#### BR-WS-STATE-003 term_ref: TERM-AG-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-GUARD-AG-AG-TOOL-040, BR-WS-STATE-003-GUARD-AG-AG-TOOL-040 | GUARD | AG-TOOL, WS-OPERATION | src-tauri/src/ag/tool_registry.rs | 557 |

#### BR-WS-STATE-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 578 |

#### BR-WS-STATE-009 term_ref: TERM-WS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-009 | EFFECT | WS-FS, WS-TIMELINE | src-tauri/src/workspace/operation.rs | 440 |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-010 | EFFECT | WS-FS, WS-TIMELINE | src-tauri/src/workspace/operation.rs | 511 |

#### BR-WS-STATE-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-STATE-010-RB-WS-WS-FS-032 | RB | WS-FS | src/components/ws/WorkspaceRemoveDialog.tsx | 16 |
| BR-WS-STATE-010-EFFECT-WS-WS-FS-305 | EFFECT | WS-FS | src/services/workspaceService.ts | 244 |
| BR-WS-STATE-010-API-WS-WS-FS-313 | API | WS-FS | src/services/workspaceService.ts | 274 |
| BR-WS-STATE-010-API-WS-WS-FS-314 | API | WS-FS | src/services/workspaceService.ts | 361 |
| BR-WS-STATE-010-RB-WS-WS-FS-034 | RB | WS-FS | src/store/workspaceShell.ts | 81 |

#### TERM-AG-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-060 | EFFECT | AG-TURN, IPC-CALL | src/services/agService.ts | 1098 |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |

#### TERM-AG-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-001-RB-AG-AG-TURN-098, BR-AG-STATE-002-RB-AG-AG-TURN-098 | RB | AG-TURN | src-tauri/src/ag/core/engine.rs | 66 |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105 | EFFECT | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/dev_log.rs | 565 |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-106, BR-AG-OBS-003-GUARD-AG-AG-TURN-106 | GUARD | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/turn_events.rs | 24 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### TERM-AG-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-007 | RB | AG-ASSIST | src/components/ed/Editor.tsx | 2074 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-002 | RB | AG-ASSIST | src/components/ed/Editor.tsx | 3986 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-004 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 36 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-005 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 60 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-006 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 78 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-003 | RB | AG-ASSIST | src/components/ed/assistPlacement.ts | 96 |
| BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-002 | EFFECT | AG-ASSIST | src/services/agAssistService.ts | 141 |
| BR-AG-STATE-003-RB-AG-AG-ASSIST-008 | RB | AG-ASSIST | src/store/assistStore.ts | 98 |

#### TERM-AG-009

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 366 |
| BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048 | GUARD | AG-TURN | src-tauri/src/ag/history.rs | 428 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-046 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 460 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-003 | QUERY | AG-TURN | src-tauri/src/ag/history.rs | 524 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-031 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 587 |

#### TERM-AG-010

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007 | EFFECT | AG-MODEL-CATALOG | src-tauri/src/ent/gateway/catalog.rs | 543 |

#### TERM-AG-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### TERM-AG-013

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### TERM-AG-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-044, BR-SYS-DATA-008-DATA-AG-AG-TOOL-044 | DATA | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 15 |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-097 | QUERY | AG-TOOL | src-tauri/src/ag/tool_platform.rs | 177 |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_registry.rs | 211 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |

#### TERM-AG-015

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-114 | DATA | AG-TOOL | src-tauri/src/ag/interaction_tools.rs | 83 |
| BR-SYS-STATE-008-DATA-AG-AG-TOOL-321 | DATA | AG-TOOL, AG-TURN | src-tauri/src/ag/plan_tools.rs | 296 |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-002, BR-SYS-PERSIST-001-EFFECT-AG-AG-TARGETSET-002 | EFFECT | AG-TURN, AG-TOOL, DATA-MIGRATE | src-tauri/src/ag/target_set.rs | 224 |
| BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-003 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 267 |
| BR-AG-DATA-004-QUERY-AG-AG-TURN-052, BR-SYS-STATE-008-QUERY-AG-AG-TURN-052 | QUERY | AG-TURN, WS-OPERATION | src-tauri/src/ag/task.rs | 1526 |
| BR-SYS-STATE-008-GUARD-AG-AG-TOOL-040, BR-WS-STATE-003-GUARD-AG-AG-TOOL-040 | GUARD | AG-TOOL, WS-OPERATION | src-tauri/src/ag/tool_registry.rs | 557 |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034 | GUARD | AG-TURN | src-tauri/src/ag/turn_control.rs | 131 |
| BR-SYS-STATE-007-EFFECT-AG-AG-TURN-034, BR-AG-STATE-001-EFFECT-AG-AG-TURN-034 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 347 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-SYS-STATE-008-RB-AG-AG-TOOL-064 | RB | AG-TOOL, AG-TURN | src-tauri/src/ag/turn_tool_loop.rs | 847 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-072 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2987 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-018 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 3065 |

#### TERM-AG-016

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | AG-TURN | src-tauri/src/ag/task.rs | 1997 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-072 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2987 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-018 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 3065 |

#### TERM-AG-017

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1281 |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1356 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-103, BR-AG-DATA-003-EFFECT-AG-AG-TURN-103 | EFFECT | AG-TURN | src-tauri/src/ag/task_runtime.rs | 80 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-AG-DATA-003-GUARD-AG-AG-TOOL-033, BR-AG-STATE-002-GUARD-AG-AG-TOOL-033 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 1402 |

#### TERM-AG-018

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-TASK-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 84 |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-004 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1820 |
| BR-SYS-STATE-008-GUARD-AG-AG-TASK-003 | GUARD | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1844 |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | AG-TURN | src-tauri/src/ag/task.rs | 1997 |
| BR-SYS-STATE-008-QUERY-AG-AG-TURN-027 | QUERY | AG-TURN | src-tauri/src/ag/task_runtime.rs | 865 |

#### TERM-AG-019

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1281 |
| BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/task.rs | 1356 |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-037 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 16 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-103, BR-AG-DATA-003-EFFECT-AG-AG-TURN-103 | EFFECT | AG-TURN | src-tauri/src/ag/task_runtime.rs | 80 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_registry.rs | 211 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034 | GUARD | AG-TURN | src-tauri/src/ag/turn_control.rs | 131 |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-036, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-036 | EFFECT | AG-TURN | src-tauri/src/ag/turn_control.rs | 522 |

#### TERM-AG-020

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024 | API | DE-DIFF, AG-TURN | src/diffCore/awareness.ts | 8 |
| BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025 | API | DE-DIFF, AG-TURN | src/diffCore/udeSummary.ts | 4 |
| BR-AG-DATA-001-DATA-AG-AG-TURN-011, BR-AG-DATA-002-DATA-AG-AG-TURN-011, BR-AG-DATA-004-DATA-AG-AG-TURN-011, BR-AG-DATA-005-DATA-AG-AG-TURN-011, BR-AG-DATA-008-DATA-AG-AG-TURN-011 | DATA | AG-TURN | src-tauri/src/ag/prompt_runtime.rs | 739 |
| BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031 | DATA | AG-TURN | src-tauri/src/ag/turn_prompt.rs | 171 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-072 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 2987 |
| BR-AG-STATE-002-RB-AG-AG-TOOL-018 | RB | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_tool_loop.rs | 3065 |

#### TERM-AG-021

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |
| BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001 | DATA | DATA-MIGRATE | src-tauri/src/types/mod.rs | 9 |

#### TERM-AG-022

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105 | EFFECT | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/dev_log.rs | 565 |
| BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048 | GUARD | AG-TURN | src-tauri/src/ag/history.rs | 428 |
| BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-046 | EFFECT | AG-TURN | src-tauri/src/ag/history.rs | 460 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-047, BR-SYS-STATE-007-QUERY-AG-AG-TURN-047 | QUERY | AG-TURN | src-tauri/src/ag/history_routes.rs | 131 |
| BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004 | QUERY | AG-TURN | src-tauri/src/ag/task.rs | 1997 |
| BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019 | API | AG-TURN | src-tauri/src/ag/turn_control.rs | 767 |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-106, BR-AG-OBS-003-GUARD-AG-AG-TURN-106 | GUARD | AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH | src-tauri/src/ag/turn_events.rs | 24 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-PERSIST-001-QUERY-AG-AG-TURN-045, BR-SYS-STATE-007-QUERY-AG-AG-TURN-045 | QUERY | AG-TURN | src-tauri/src/ag/turn_events.rs | 1061 |
| BR-AG-OBS-001-DATA-AG-AG-TURN-043, BR-AG-STATE-001-DATA-AG-AG-TURN-043, BR-AG-STATE-002-DATA-AG-AG-TURN-043, BR-AG-PERSIST-001-DATA-AG-AG-TURN-043, BR-SYS-STATE-007-DATA-AG-AG-TURN-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ipc/mod.rs | 141 |

#### TERM-AG-023

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-001-DATA-AG-AG-TOOL-043, BR-AG-DATA-008-DATA-AG-AG-TOOL-043, BR-SYS-DATA-008-DATA-AG-AG-TOOL-043 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/tool_exec.rs | 281 |
| BR-AG-OBS-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-001-EFFECT-AG-AG-TURN-044, BR-AG-STATE-002-EFFECT-AG-AG-TURN-044, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-044, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-044 | EFFECT | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_events.rs | 574 |
| BR-AG-OBS-001-API-AG-AG-TURN-018, BR-AG-STATE-001-API-AG-AG-TURN-018, BR-AG-STATE-004-API-AG-AG-TURN-018, BR-AG-DATA-008-API-AG-AG-TURN-018, BR-ED-DATA-008-API-AG-AG-TURN-018, BR-SYS-STATE-007-API-AG-AG-TURN-018, BR-SYS-DATA-008-API-AG-AG-TURN-018 | API | AG-TURN, AG-TOOL | src-tauri/src/ag/turn_runtime.rs | 1011 |
| BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001 | DATA | DATA-MIGRATE | src-tauri/src/types/mod.rs | 9 |

#### TERM-AG-025

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-002-GUARD-AG-AG-VISUAL-WORKBENCH-001 | GUARD | AG-VISUAL-WORKBENCH | src-tauri/src/ag/ui_tools.rs | 68 |

#### TERM-AG-029

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-VERIFY-003-GUARD-AG-AG-ACTION-ENGINE-001, BR-AG-STATE-007-GUARD-AG-AG-ACTION-ENGINE-001 | GUARD | AG-ACTION-ENGINE | src-tauri/src/ag/policy_engine.rs | 154 |

#### TERM-AG-031

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-020-DATA-AG-AG-TURN-001 | DATA | AG-TURN | src-tauri/src/ag/attachments.rs | 488 |
| BR-SYS-DATA-011-DATA-SYS-REF-INJECT-001 | DATA | REF-INJECT | src-tauri/src/types/mod.rs | 841 |

#### TERM-AG-033

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-RB-AG-AG-TURN-102 | RB | AG-TURN | src-tauri/src/ag/prompt_packs.rs | 21 |

#### TERM-AG-034

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-RB-AG-AG-TURN-102 | RB | AG-TURN | src-tauri/src/ag/prompt_packs.rs | 21 |

#### TERM-AG-035

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-002-RB-AG-AG-TURN-102 | RB | AG-TURN | src-tauri/src/ag/prompt_packs.rs | 21 |

#### TERM-AST-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-950, BR-AST-DATA-003-API-AST-AST-MEMORY-950 | API | AST-MEMORY | src/services/astService.ts | 24 |
| BR-AST-DATA-001-API-AST-AST-MEMORY-951, BR-AST-DATA-004-API-AST-AST-MEMORY-951 | API | AST-MEMORY | src/services/astService.ts | 37 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-952, BR-AST-DATA-004-API-AST-AST-MEMORY-952 | API | AST-MEMORY | src/services/astService.ts | 54 |
| BR-AST-STATE-001-API-AST-AST-MEMORY-954, BR-AST-DATA-003-API-AST-AST-MEMORY-954 | API | AST-MEMORY | src/services/astService.ts | 80 |
| BR-AST-DATA-002-DATA-AG-AG-TURN-130, BR-AG-DATA-001-DATA-AG-AG-TURN-130, BR-AG-DATA-005-DATA-AG-AG-TURN-130, BR-AST-DATA-003-DATA-AG-AG-TURN-130 | DATA | AG-TURN, AST-MEMORY | src-tauri/src/ag/memory_assembly.rs | 301 |
| BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940 | API | AST-MEMORY, REF-INJECT, IPC-CALL | src-tauri/src/ast/routes.rs | 62 |

#### TERM-AST-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-966 | EFFECT | AST-MEMORY | src-tauri/src/ast/reclassify.rs | 139 |

#### TERM-CLOUD-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-OBS-002-GUARD-AG-AG-TURN-104 | GUARD | AG-TURN, AG-ACTION-ENGINE, AG-ASSIST | src-tauri/src/ag/dev_log.rs | 99 |
| BR-AG-DATA-015-EFFECT-AG-AG-TOOL-099 | EFFECT | AG-TOOL | src-tauri/src/ent/gateway/web.rs | 6 |
| BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111 | GUARD | CLOUD-GATE, AG-TURN | src-tauri/src/ent/telemetry.rs | 317 |
| BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112, BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112 | EFFECT | CLOUD-GATE, AG-TURN | src-tauri/src/ent/telemetry.rs | 379 |

#### TERM-CORE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-QUERY-AG-AG-TOOL-103 | QUERY | AG-TOOL | src-tauri/src/ag/doc_review_tools.rs | 313 |
| BR-AG-DATA-016-RB-AG-AG-TOOL-111 | RB | AG-TOOL | src-tauri/src/ag/format_convert_tools.rs | 138 |

#### TERM-DE-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-GUARD-AG-AG-TARGETSET-003 | GUARD | AG-TOOL, DE-DIFF | src-tauri/src/ag/target_set.rs | 359 |

#### TERM-DE-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024 | API | DE-DIFF, AG-TURN | src/diffCore/awareness.ts | 8 |
| BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023 | API | DE-DIFF, ED-EDIT | src/diffCore/coordinator.ts | 6 |
| BR-DE-DATA-001-API-DE-DE-DIFF-021, BR-DE-STATE-001-API-DE-DE-DIFF-021 | API | DE-DIFF | src/diffCore/hostRegistry.ts | 7 |
| BR-DE-DATA-001-EFFECT-DE-DE-DIFF-022, BR-DE-STATE-001-EFFECT-DE-DE-DIFF-022 | EFFECT | DE-DIFF, ED-EDIT | src/diffCore/navigator.ts | 14 |
| BR-DE-DATA-001-DATA-DE-DE-DIFF-020, BR-DE-STATE-001-DATA-DE-DE-DIFF-020 | DATA | DE-DIFF | src/diffCore/types.ts | 5 |
| BR-DE-STATE-001-RB-DE-DE-DIFF-002 | RB | DE-DIFF | src/store/deStore.ts | 428 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

#### TERM-DE-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025 | API | DE-DIFF, AG-TURN | src/diffCore/udeSummary.ts | 4 |
| BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006 | IO | DE-DIFF | src-tauri/src/de/store.rs | 74 |

#### TERM-DE-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | DE-DIFF | src/components/de/DiffCard.tsx | 459 |
| BR-DE-DATA-001-RB-DE-DE-DIFF-007, BR-DE-STATE-001-RB-DE-DE-DIFF-007 | RB | DE-DIFF, ED-EDIT | src/store/deStore.ts | 322 |
| BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006 | IO | DE-DIFF | src-tauri/src/de/store.rs | 74 |

#### TERM-DOC-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 572 |

#### TERM-DOC-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-001-QUERY-AG-AG-TOOL-011, BR-ED-DATA-003-QUERY-AG-AG-TOOL-011 | QUERY | AG-TOOL | src-tauri/src/ag/blocks.rs | 373 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 427 |

#### TERM-DOC-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-007-DATA-ED-ED-EDIT-018 | DATA | ED-EDIT | src/components/ed/extensions/TableCellShading.ts | 61 |
| BR-ED-DATA-007-RB-ED-ED-EDIT-018 | RB | ED-EDIT, DE-DIFF | src/services/edTableOps.ts | 457 |
| BR-ED-DATA-007-EFFECT-ED-ED-EDIT-014 | EFFECT | ED-EDIT, DE-DIFF | src/services/edTableOps.ts | 505 |

#### TERM-DOC-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 572 |

#### TERM-DOC-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245 | IO | DOC-CONVERT | src-tauri/src/doc/routes.rs | 572 |

#### TERM-ED-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-180, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-180 | EFFECT | ED-EDIT, DE-DIFF | src/services/edRichDocDiffRuntime.ts | 9 |
| BR-AG-DATA-001-QUERY-AG-AG-TURN-010, BR-DOC-DATA-003-QUERY-AG-AG-TURN-010 | QUERY | AG-TURN | src-tauri/src/ag/blocks.rs | 671 |

#### TERM-ED-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-002-RB-ED-ED-DECOR-001 | RB | ED-DECOR | src/components/ed/extensions/DiffDecorationExtension.ts | 179 |

#### TERM-ED-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-STATE-001-EFFECT-ED-ED-EDIT-012 | EFFECT | ED-EDIT | src/services/edLocate.ts | 580 |
| BR-ED-DATA-005-RB-ED-ED-EDIT-008 | RB | ED-EDIT | src/services/edStyleOps.ts | 334 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-021, BR-ED-DATA-005-GUARD-AG-AG-TOOL-021 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 1637 |
| BR-ED-DATA-005-QUERY-ED-ED-EDIT-009 | QUERY | ED-EDIT | src-tauri/src/ag/blocks.rs | 1218 |

#### TERM-ED-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-RB-ED-ED-EDIT-094 | RB | ED-EDIT | src/services/edEditQueue.ts | 146 |
| BR-ED-DATA-004-QUERY-ED-ED-EDIT-010 | QUERY | ED-EDIT | src/services/edLocate.ts | 422 |

#### TERM-ED-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-021, BR-ED-DATA-005-GUARD-AG-AG-TOOL-021 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 1637 |

#### TERM-ED-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-001-DATA-ED-ED-EDIT-002, BR-ED-DATA-007-DATA-ED-ED-EDIT-002 | DATA | ED-EDIT | src/components/ed/extensions/TableIdExtension.ts | 18 |

#### TERM-ED-008

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003 | RB | DE-DIFF | src/components/de/DiffCard.tsx | 459 |
| BR-AG-DATA-001-EFFECT-AG-AG-TURN-005 | EFFECT | AG-TURN | src/services/agContextCollector.ts | 662 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-006, BR-AG-DATA-001-EFFECT-AG-AG-TURN-006 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src/services/agService.ts | 982 |
| BR-DE-DATA-002-EFFECT-DE-DE-DIFF-009 | EFFECT | DE-DIFF | src/services/deService.ts | 615 |
| BR-SYS-DATA-006-RB-ED-ED-EDIT-027, BR-ED-DATA-003-RB-ED-ED-EDIT-027 | RB | ED-EDIT | src/services/edImageOps.ts | 279 |
| BR-DE-DATA-002-RB-ED-DE-DIFF-028 | RB | DE-DIFF | src/services/edImageOps.ts | 547 |
| BR-SYS-DATA-006-DATA-AG-AG-TOOL-002 | DATA | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 913 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-022, BR-ED-DATA-003-GUARD-AG-AG-TOOL-022 | GUARD | AG-TOOL | src-tauri/src/ag/bdocx_capabilities.rs | 2007 |
| BR-SYS-DATA-006-GUARD-AG-AG-TOOL-004, BR-ED-DATA-001-GUARD-AG-AG-TOOL-004, BR-ED-DATA-003-GUARD-AG-AG-TOOL-004 | GUARD | AG-TOOL | src-tauri/src/ag/edit_image_runtime.rs | 8 |
| BR-SYS-STATE-008-EFFECT-AG-AG-TURN-032, BR-AG-DATA-001-EFFECT-AG-AG-TURN-032 | EFFECT | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 176 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-005, BR-AG-DATA-001-GUARD-AG-AG-TURN-005 | GUARD | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/task.rs | 235 |
| BR-SYS-STATE-008-GUARD-AG-AG-TURN-006, BR-AG-DATA-001-GUARD-AG-AG-TURN-006 | GUARD | AG-TURN, ED-EDIT | src-tauri/src/ag/task.rs | 353 |
| BR-SYS-STATE-008-API-AG-AG-TURN-003, BR-AG-DATA-001-API-AG-AG-TURN-003 | API | AG-TURN, DE-DIFF, ED-EDIT | src-tauri/src/ag/turn_control.rs | 857 |
| BR-DE-DATA-002-EFFECT-WS-DE-DIFF-004 | EFFECT | DE-DIFF | src-tauri/src/workspace/diff_apply.rs | 232 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

#### TERM-ED-011

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-311 | DATA | ED-EDIT | src/components/ed/extensions/verticalTextLayout.ts | 2 |

#### TERM-ED-012

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-003-DATA-ED-ED-EDIT-311 | DATA | ED-EDIT | src/components/ed/extensions/verticalTextLayout.ts | 2 |

#### TERM-ED-014

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-ED-DATA-012-DATA-ED-ED-EDIT-314 | DATA | ED-EDIT | src/components/ed/docEncryption.ts | 2 |

#### TERM-ED-021

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146 | EFFECT | ED-EDIT | src/services/edUdeBridge.ts | 43 |

#### TERM-ED-022

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146 | EFFECT | ED-EDIT | src/services/edUdeBridge.ts | 43 |

#### TERM-KB-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-KB-DATA-002-QUERY-AG-AG-TOOL-105 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 19 |

#### TERM-REF-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-004-DATA-AG-REF-INJECT-033 | DATA | REF-INJECT | src/components/ag/Composer.tsx | 95 |
| BR-REF-DATA-004-RB-REF-REF-INJECT-001 | RB | REF-INJECT | src/services/referencePayload.ts | 674 |
| BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001 | DATA | AG-TURN, AG-TOOL | src-tauri/src/ag/target_set.rs | 32 |

#### TERM-REF-005

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-REF-DATA-003-DATA-REF-REF-INJECT-002, BR-REF-VERIFY-001-DATA-REF-REF-INJECT-002, BR-SYS-DATA-007-DATA-REF-REF-INJECT-002 | DATA | REF-INJECT | src-tauri/src/reference/context.rs | 182 |

#### TERM-SYS-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-009 | API | SYS-ACTION-BUS | src/services/uiCommandRegistry.ts | 295 |
| BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-007 | IO | SYS-ACTION-BUS | src-tauri/src/action_engine/router.rs | 142 |
| BR-AG-DATA-018-QUERY-AG-AG-ACTION-ENGINE-002 | QUERY | AG-ACTION-ENGINE | src-tauri/src/ag/action_meta_tools.rs | 97 |
| BR-AG-DATA-018-RB-AG-AG-ACTION-ENGINE-003, BR-AG-STATE-007-RB-AG-AG-ACTION-ENGINE-003 | RB | AG-ACTION-ENGINE | src-tauri/src/ag/action_meta_tools.rs | 327 |

#### TERM-TPL-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-106 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 84 |
| BR-TPL-DATA-001-QUERY-AG-AG-TOOL-107 | QUERY | AG-TOOL | src-tauri/src/ag/local_assets_tools.rs | 117 |

#### TERM-WS-001

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-002-QUERY-AG-AG-TOOL-012, BR-AG-DATA-001-QUERY-AG-AG-TOOL-012, BR-WS-DATA-001-QUERY-AG-AG-TOOL-012 | QUERY | AG-TOOL | src-tauri/src/ag/tool_exec.rs | 630 |
| BR-AG-STATE-002-GUARD-AG-AG-TOOL-035, BR-SYS-STATE-007-GUARD-AG-AG-TOOL-035, BR-AG-DATA-003-GUARD-AG-AG-TOOL-035, BR-WS-DATA-001-GUARD-AG-AG-TOOL-035 | GUARD | AG-TOOL | src-tauri/src/ag/tool_registry.rs | 598 |
| BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-011, BR-WS-DATA-001-GUARD-DOC-DOC-CONVERT-011 | GUARD | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 335 |
| BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-015, BR-WS-DATA-001-IO-DOC-DOC-CONVERT-015 | IO | DOC-CONVERT | src-tauri/src/doc/image_media.rs | 569 |

#### TERM-WS-002

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-002-QUERY-AG-AG-TOOL-104 | QUERY | AG-TOOL | src-tauri/src/ag/doc_review_tools.rs | 468 |

#### TERM-WS-003

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-003-EFFECT-AG-AG-TURN-037 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 16 |
| BR-AG-STATE-002-API-AG-WS-OPERATION-005, BR-AG-DATA-003-API-AG-WS-OPERATION-005, BR-SYS-STATE-008-API-AG-WS-OPERATION-005, BR-WS-STATE-003-API-AG-WS-OPERATION-005, BR-WS-PERSIST-003-API-AG-WS-OPERATION-005, BR-WS-OBS-002-API-AG-WS-OPERATION-005 | API | AG-TURN, AG-TOOL, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 198 |
| BR-SYS-STATE-008-GUARD-AG-AG-TOOL-040, BR-WS-STATE-003-GUARD-AG-AG-TOOL-040 | GUARD | AG-TOOL, WS-OPERATION | src-tauri/src/ag/tool_registry.rs | 557 |

#### TERM-WS-004

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-STATE-001-API-AG-AG-TURN-070, BR-AG-PERSIST-001-API-AG-AG-TURN-070 | API | AG-TURN, WS-OPERATION | src-tauri/src/ag/task_runtime.rs | 815 |
| BR-AG-STATE-001-EFFECT-AG-AG-TURN-069, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-069 | EFFECT | AG-TURN, WS-OPERATION | src-tauri/src/ag/turn_events.rs | 1382 |
| BR-WS-STATE-003-RB-WS-WS-OPERATION-001, BR-WS-PERSIST-003-RB-WS-WS-OPERATION-001 | RB | WS-OPERATION | src-tauri/src/workspace/operation.rs | 143 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001 | API | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2801 |
| BR-WS-STATE-003-QUERY-WS-WS-OPERATION-006, BR-WS-DATA-003-QUERY-WS-WS-OPERATION-006 | QUERY | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2831 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 2958 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-008, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-008 | EFFECT | WS-OPERATION, AG-TURN | src-tauri/src/workspace/operation.rs | 3544 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-002, BR-WS-DATA-003-API-WS-WS-OPERATION-002, BR-WS-OBS-002-API-WS-WS-OPERATION-002 | API | WS-OPERATION | src-tauri/src/workspace/routes.rs | 2012 |

#### TERM-WS-006

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-003, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-003 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 379 |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-009 | EFFECT | WS-FS, WS-TIMELINE | src-tauri/src/workspace/operation.rs | 440 |
| BR-WS-STATE-009-EFFECT-WS-WS-FS-010 | EFFECT | WS-FS, WS-TIMELINE | src-tauri/src/workspace/operation.rs | 511 |
| BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004 | EFFECT | WS-TIMELINE | src-tauri/src/workspace/operation.rs | 578 |
| BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003 | EFFECT | WS-OPERATION | src-tauri/src/workspace/operation.rs | 3521 |

#### TERM-WS-007

| codes | type | chain | 文件 | 行号 |
| --- | --- | --- | --- | --- |
| BR-AG-DATA-016-RB-AG-AG-TOOL-111 | RB | AG-TOOL | src-tauri/src/ag/format_convert_tools.rs | 138 |
| BR-WS-STATE-003-API-WS-WS-OPERATION-004, BR-WS-DATA-003-API-WS-WS-OPERATION-004, BR-WS-OBS-002-API-WS-WS-OPERATION-004 | API | WS-OPERATION, DE-DIFF, ED-EDIT | src-tauri/src/workspace/routes.rs | 2414 |

### 测试能力索引

动态发现：前端测试文件 60；Rust 内联测试文件 176；Rust 集成测试文件 2；测试用例约 2391。

| module | risk | test assets | test cases | layers | frontend baseline → target |
|---|---|---:|---:|---|---:|
| CORE | high | 11 | 400 | component:2, governance:2, service:2, unit:5 | 2/2 → 2 |
| SYS | critical | 69 | 1211 | component:9, integration:2, service:7, state:2, unit:49 | 8/8 → 3 |
| WS | critical | 31 | 572 | component:2, integration:1, service:5, unit:23 | 3/3 → 2 |
| ED | critical | 51 | 1152 | component:6, service:10, state:1, unit:34 | 30/30 → 30 |
| DE | critical | 27 | 625 | component:3, integration:1, service:3, unit:20 | 2/2 → 2 |
| AG | critical | 101 | 1178 | component:3, governance:1, integration:2, service:4, state:1, unit:90 | 3/4 → 4 |
| CBT | critical | 4 | 12 | unit:4 | 0/0 → 0 |
| DOC | critical | 40 | 611 | component:2, service:2, unit:36 | 1/1 → 1 |
| PRV | high | 14 | 312 | component:3, service:2, unit:9 | 4/4 → 3 |
| REF | high | 13 | 313 | component:1, service:2, unit:10 | 1/1 → 1 |
| AST | high | 11 | 65 | component:1, unit:10 | 1/1 → 1 |
| KB | high | 4 | 25 | unit:4 | 0/0 → 0 |
| TPL | high | 3 | 8 | unit:3 | 0/0 → 0 |
| ACCT | critical | 7 | 28 | unit:7 | 0/0 → 0 |
| ENT | critical | 14 | 67 | component:1, unit:13 | 0/0 → 0 |
| GW | high | 0 | 0 | none | 0/0 → 0 |
| WEB | low | 5 | 44 | unit:5 | 5/5 → 5 |

系统验证登记（自动化证据与人工验证证据分开）：

| validation | phase | modules | automation | status |
|---|---|---|---|---|
| VAL-CORE-EDIT-DIFF-SAVE | G5 | ED, DE, AG, WS, SYS | partial | active |
| VAL-CORE-CLOSE-RECOVERY | G5 | SYS, ED, DE, WS | partial | deferred |
| VAL-EDIT-BXLSX-PHASE3 | G5 | ED, DOC, AG, DE, WS, SYS | partial | active |

### 产品能力索引

> 来源：`.governance/product-capability-registry.json`；由 `product:generate` 和 `product:audit` 派生。
> 注册表追溯审计通过。

| 变体 | 能力 | 用户旅程 | 格式 | 正式主链 | 自动化 | 系统验证 | 当前结论 |
|---|---|---|---|---|---|---|---|
| VAR-EDIT-BXLSX-SESSION-EDIT | 在 BXlsx 网格中编辑并保存 | 完成一次文档协作 | bxlsx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-BXLSX-ADVANCED-VISUAL | BXlsx 高级编辑、图表与视觉导出 | 完成一次文档协作 | bxlsx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-MARKDOWN-SAFE-SAVE | 编辑 Markdown 并安全保存 | 完成一次文档协作 | markdown | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-HTML-ROUNDTRIP | 在独立 HTML 画布中无损直编并保存 | 完成一次文档协作 | html | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-TEXT-LINE-BLOCKS | 编辑纯文本并按行定位内容块 | 完成一次文档协作 | text | ED-EDIT | partial | pending | 自动化部分覆盖 |
| VAR-EDIT-BDOCX-SUPPORTED-SUBSET | 编辑 BDocx 支持子集并保存重开 | 完成一次文档协作 | bdocx | DOC-CONVERT | passed | pending | 自动化已通过，待系统验证 |
| VAR-OPEN-NATIVE-DOCX-PREVIEW | 打开原生 DOCX 只读预览并创建 EditDraft | 完成一次文档协作 | docx | — | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-PPTX-CANVAS | 在可编辑 PPTX 画布上编辑并保存 BPptx | 完成一次文档协作 | pptx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-PPTX-LAYOUT-SWITCH | 切换 PPTX 幻灯片版式并保留占位符继承 | 完成一次文档协作 | pptx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-PPTX-RUN-RICHTEXT | PPTX run 级富文本与局部改字 | 完成一次文档协作 | pptx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-HTML-INSPECT-CANVAS | 零信任双档画布直编（inspect/run） | 完成一次文档协作 | html | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-HTML-OP-JOURNAL | 18 算子无损编辑与可屏蔽日志回滚 | 完成一次文档协作 | html | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-EXPORT-HTML-SELF-CONTAINED | HTML 分屏增量热补丁与自包含导出 | 完成一次文档协作 | html | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-AGENT-BXLSX-DRAFT-PROPOSAL | 代理以统一算子修改 BXlsx 并生成单张 DiffCard | 完成一次文档协作 | bxlsx | AG-TOOL | passed | pending | 自动化已通过，待系统验证 |
| VAR-AGENT-BXLSX-INSPECT-LINT | 代理只读观测与全表体检 BXlsx | 完成一次文档协作 | bxlsx | AG-TOOL | passed | pending | 自动化已通过，待系统验证 |
| VAR-AGENT-TEXTUAL-DIFF | 代理修改文本、Markdown 或 HTML 内容块 | 完成一次文档协作 | text / markdown / html | AG-TURN | partial | blocked | 自动化部分覆盖 |
| VAR-AGENT-BDOCX-STRUCTURED-EDIT | 代理以结构化操作修改 BDocx | 完成一次文档协作 | bdocx | AG-TURN | passed | blocked | 自动化已通过，待系统验证 |
| VAR-AGENT-PPTX-DIFFCARD | 代理以 PptxOp 批次修改 PPTX 并聚合单张 DiffCard | 完成一次文档协作 | pptx | AG-TURN | passed | pending | 自动化已通过，待系统验证 |
| VAR-AGENT-PPTX-INSPECT | 代理只读查询 PPTX 算子目录与逐页结构 | 完成一次文档协作 | pptx | AG-TOOL | passed | pending | 自动化已通过，待系统验证 |
| VAR-WS-CREATE-RESOURCE | 新建文件或文件夹 | 完成一次文档协作 | markdown / text / html / bdocx / folder | WS-FS | partial | pending | 自动化部分覆盖 |
| VAR-WS-DELETE-FOLDER | 文件夹删除两级语义 | 完成一次文档协作 | folder | WS-FS | partial | pending | 自动化部分覆盖 |
| VAR-WS-SAVE-TIMELINE | 保存成功记时间轴节点 | 完成一次文档协作 | markdown / text / html / bdocx | WS-TIMELINE | partial | pending | 自动化部分覆盖 |
| VAR-AG-MODEL-CONFIG | 模型配置体系（来源分层+能力偏好+预设清单+BYOK管理） | 完成一次文档协作 | markdown / text / html / bdocx | — | partial | pending | 自动化部分覆盖 |
| VAR-PRV-CACHE-LOCAL-OPEN | 预览缓存落盘与本地打开 | 完成一次文档协作 | docx / xlsx / pptx / pdf | PRV-VIEW | passed | pending | 自动化已通过，待系统验证 |
| VAR-PRV-TOOLBAR-ADAPTIVE | 预览模式工具栏自适应 | 完成一次文档协作 | docx / xlsx / pptx | — | passed | pending | 自动化已通过，待系统验证 |
| VAR-PRV-PPTX-READONLY | 只读预览与放映原生 PPTX | 完成一次文档协作 | pptx | PRV-VIEW | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-PPTX-EXPORT-SLIDESHOW | 从编辑画布放映并导出多页 PDF/PNG | 完成一次文档协作 | pptx | ED-EDIT | passed | pending | 自动化已通过，待系统验证 |
| VAR-CTX-MENU-UNIFIED | 统一右键菜单 | 完成一次文档协作 | markdown / text / html / bdocx / folder | — | partial | pending | 自动化部分覆盖 |
| VAR-ED-SELECTION-PERSIST | 选区失焦持久化 | 完成一次文档协作 | markdown / text / html / bdocx | — | partial | pending | 自动化部分覆盖 |
| VAR-ED-SELECTION-DRAG | 选区拖动不错位 | 完成一次文档协作 | markdown / text / html / bdocx | — | partial | pending | 自动化部分覆盖 |
| VAR-EDIT-TOOLBAR-CONTEXTUAL | 工具栏上下文分组与编辑操作富化 | 完成一次文档协作 | markdown / text / html / bdocx | — | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-FONT-LOCAL-LIBRARY | 本地字体库同步 | 完成一次文档协作 | markdown / html / bdocx | — | passed | pending | 自动化已通过，待系统验证 |
| VAR-EDIT-HIGHLIGHT-BACKGROUND | 高亮收敛为文字背景 | 完成一次文档协作 | markdown / html / bdocx | — | passed | pending | 自动化已通过，待系统验证 |
| VAR-AG-UNIFIED-ACTION-ENGINE | 按需动作发现、三门禁分级策略与跨端动作路由 | 完成一次文档协作 | markdown / text / html / bdocx / docx / pptx / xlsx | AG-ACTION-ENGINE | passed | pending | 自动化已通过，待系统验证 |

### triage 汇总

| codes | 文件 | 分类 | 已解决 |
| --- | --- | --- | --- |
| UTIL-ACCT-CLOUD-AUTH-001 | src/services/acctPortal.ts | VALID_EMPTY | 否 |
| UTIL-ACCT-CLOUD-AUTH-002 | src/services/acctPortal.ts | VALID_EMPTY | 否 |
| UTIL-ACCT-CLOUD-AUTH-003 | src/services/acctPortal.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-001 | src/components/ag/AgentPanel.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-002 | src/components/ag/AgentPanel.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-003 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-004 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-005 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-006 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-007 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-008 | src/components/ag/toolLabels.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-009 | src/components/ag/taskRunView.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-010 | src/components/ag/taskRunView.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-011 | src/components/ag/taskRunView.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-012 | src/components/ag/taskRunView.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-013 | src/components/ag/MessageMath.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-014 | src/components/ag/MessageMath.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-015 | src/services/agContextCollector.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-016 | src/services/agContextCollector.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-017 | src/services/agContextCollector.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-018 | src/services/agContextCollector.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-019 | src/store/agStore.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-020 | src/store/agStore.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-021 | src/services/agService.ts | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-022 | src/components/ag/AgentSessionContext.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-023 | src/components/ag/AgentSessionsPanel.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-024 | src/components/ag/ByokSetupCard.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-025 | src/components/ag/DeliverablesCard.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-026 | src/components/ag/QuestionDecisionCard.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-027 | src/components/ag/SecretMask.tsx | VALID_EMPTY | 否 |
| UTIL-AG-AG-TURN-028 | src/store/modelStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-001 | src/diffCore/coordinator.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-002 | src/diffCore/coordinator.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-003 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-004 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-005 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-006 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-007 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-008 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-009 | src/diffCore/awareness.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-010 | src/store/deStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-011 | src/store/deStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-012 | src/store/deStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-013 | src/store/deStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-014 | src/store/deStore.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-015 | src/diffCore/types.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-016 | src/diffCore/types.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-017 | src/diffCore/types.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-018 | src/diffCore/udeSummary.ts | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-019 | src/components/de/DiffCard.tsx | VALID_EMPTY | 否 |
| UTIL-DE-DE-DIFF-020 | src/diffCore/navigator.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-001 | src-tauri/src/doc/native_docx/xml.rs | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-002 | src-tauri/src/doc/native_docx/xml.rs | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-003 | src-tauri/src/doc/native_docx/xml.rs | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-004 | src-tauri/src/doc/native_docx/xml.rs | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-207 | src-tauri/src/doc/native_docx/archive.rs | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-334 | src-tauri/src/doc/xlsx_styles.rs | RULE_MISSING | 否 |
| UTIL-DOC-DOC-CONVERT-335 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-336 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-337 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-338 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-339 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-340 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-341 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-342 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-343 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-344 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-345 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-346 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-347 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-348 | src/docxEngine/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-349 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-350 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-351 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-352 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-353 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-354 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-355 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-356 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-357 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-358 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-359 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-360 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-361 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-362 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-363 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-364 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-365 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-366 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-367 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-368 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-369 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-370 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-371 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-372 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-373 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-374 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-375 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-376 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-377 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-378 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-379 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-380 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-381 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-382 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-383 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-384 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-385 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-386 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-387 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-388 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-389 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-390 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-391 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-392 | src/docxEngine/parse-props.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-401 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-400 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-399 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-398 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-397 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-396 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-395 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-394 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-393 | src/docxEngine/parse-xml-text.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-408 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-407 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-406 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-405 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-404 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-403 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-402 | src/docxEngine/blockAnchors.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-416 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-415 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-414 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-413 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-412 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-411 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-410 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-409 | src/docxEngine/chart.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-424 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-423 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-422 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-421 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-420 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-419 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-418 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-417 | src/docxEngine/parse-drawing-geometry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-430 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-429 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-428 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-427 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-426 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-425 | src/docxEngine/list-markers.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-436 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-435 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-434 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-433 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-432 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-431 | src/docxEngine/math.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-442 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-441 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-440 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-439 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-438 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-437 | src/docxEngine/parse-vml.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-449 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-448 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-447 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-446 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-445 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-444 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-443 | src/docxEngine/styleCascadeResolver.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-456 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-455 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-454 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-453 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-452 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-451 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-450 | src/docxEngine/parse-package.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-464 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-463 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-462 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-461 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-460 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-459 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-458 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-457 | src/docxEngine/section.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-470 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-469 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-468 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-467 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-466 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-465 | src/docxEngine/sources.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-476 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-475 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-474 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-473 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-472 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-471 | src/docxEngine/theme.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-480 | src/docxEngine/font-table.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-479 | src/docxEngine/font-table.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-478 | src/docxEngine/font-table.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-477 | src/docxEngine/font-table.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-484 | src/docxEngine/symbol-fonts.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-483 | src/docxEngine/symbol-fonts.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-482 | src/docxEngine/symbol-fonts.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-481 | src/docxEngine/symbol-fonts.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-488 | src/docxEngine/parse-sdt.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-487 | src/docxEngine/parse-sdt.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-486 | src/docxEngine/parse-sdt.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-485 | src/docxEngine/parse-sdt.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-491 | src/docxEngine/parse-fields.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-490 | src/docxEngine/parse-fields.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-489 | src/docxEngine/parse-fields.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-495 | src/docxEngine/watermark.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-494 | src/docxEngine/watermark.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-493 | src/docxEngine/watermark.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-492 | src/docxEngine/watermark.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-499 | src/docxEngine/ink.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-498 | src/docxEngine/ink.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-497 | src/docxEngine/ink.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-496 | src/docxEngine/ink.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-503 | src/docxEngine/notesPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-502 | src/docxEngine/notesPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-501 | src/docxEngine/notesPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-500 | src/docxEngine/notesPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-506 | src/docxEngine/headerFooterPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-505 | src/docxEngine/headerFooterPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-504 | src/docxEngine/headerFooterPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-508 | src/docxEngine/commentsPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-507 | src/docxEngine/commentsPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-510 | src/docxEngine/docxToPmJson.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-509 | src/docxEngine/docxToPmJson.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-512 | src/docxEngine/metafile.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-511 | src/docxEngine/metafile.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-514 | src/docxEngine/notes.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-513 | src/docxEngine/notes.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-516 | src/docxEngine/ooxml-normalize.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-515 | src/docxEngine/ooxml-normalize.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-518 | src/docxEngine/parse-styles.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-517 | src/docxEngine/parse-styles.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-520 | src/docxEngine/styleRegistry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-519 | src/docxEngine/styleRegistry.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-522 | src/docxEngine/tiff.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-521 | src/docxEngine/tiff.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-524 | src/docxEngine/zip-load.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-523 | src/docxEngine/zip-load.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-525 | src/docxEngine/pmToDocxPatch.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-526 | src/docxEngine/scan.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-528 | src/docxEngine/parse-block-passes.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-527 | src/docxEngine/parse-block-passes.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-529 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-530 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-531 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-532 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-533 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-534 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-EDIT-535 | src/services/docServicePptx.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-536 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-537 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-DOC-DOC-CONVERT-538 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-001 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-002 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-003 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-004 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-005 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-006 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-007 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-008 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-009 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-010 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-011 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-012 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-013 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-014 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-015 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-016 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-017 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-018 | src/documentLayout/pagination-sections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-019 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-020 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-021 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-022 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-023 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-024 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-025 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-026 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-027 | src/documentLayout/pagination-slices.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-038 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-037 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-036 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-035 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-034 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-033 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-032 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-031 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-030 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-029 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-028 | src/documentLayout/semantics.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-041 | src/documentLayout/pagination-lines.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-040 | src/documentLayout/pagination-lines.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-039 | src/documentLayout/pagination-lines.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-043 | src/documentLayout/pagination-measure.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-042 | src/documentLayout/pagination-measure.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-045 | src/documentLayout/fonts.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-044 | src/documentLayout/fonts.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-046 | src/documentLayout/cjkTypography.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-047 | src/documentLayout/dom-range.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-048 | src/documentLayout/formula.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-049 | src/documentLayout/previewAdapter.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-053 | src/documentLayout/engine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-052 | src/documentLayout/engine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-051 | src/documentLayout/engine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-050 | src/documentLayout/engine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-054 | src/services/docService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-066 | src/docxUde/adapters.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-067 | src/docxUde/blockAndObjectOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-068 | src/docxUde/fingerprint.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-071 | src/docxUde/schema.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-070 | src/docxUde/schema.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-069 | src/docxUde/schema.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-072 | src/docxUde/sideDomains.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-073 | src/docxUde/spanOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-074 | src/docxUde/state.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-075 | src/htmlUde/envelope.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-076 | src/htmlUde/ops.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-077 | src/htmlUde/vault.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-078 | src/components/ed/PlainTextEditor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-079 | src/components/ed/docEncryption.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-080 | src/components/ed/edCommands.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-081 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-082 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-083 | src/components/ed/richDocDiffAdapter.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-084 | src/components/ed/edCommands.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-085 | src/components/ed/edCommands.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-087 | src/services/xlsxService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-088 | src/services/xlsxService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-089 | src/docxUde/fingerprint.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-090 | src/docxUde/sideDomains.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-091 | src/docxUde/state.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-092 | src/htmlUde/vault.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-093 | src/services/edLocate.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-094 | src/services/xlsxService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-095 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-096 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-114 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-115 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-099 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-100 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-116 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-117 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-118 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-119 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-120 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-121 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-122 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-123 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-109 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-125 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-126 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-113 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-127 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-128 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-129 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-130 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-131 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-132 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-133 | src/components/ed/pasteOptions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-124 | src/sheet/interaction/SheetInteractionUtils.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-134 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-135 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-136 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-137 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-138 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-139 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-140 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-141 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-142 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-143 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-144 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-145 | src/sheet/interaction/SheetDataOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-146 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-147 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-148 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-149 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-150 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-151 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-152 | src/store/edViewPrefsStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-153 | src/services/edEditQueue.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-154 | src/services/edEditQueue.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-155 | src/services/edEditQueue.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-156 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-157 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-158 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-159 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-160 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-161 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-162 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-163 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-164 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-165 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-166 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-167 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-168 | src/components/ed/extensions/Pagination.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-169 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-170 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-171 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-172 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-173 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-174 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-175 | src/components/ed/pptx/pptxExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-176 | src/services/edLocate.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-177 | src/services/edLocate.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-178 | src/services/edLocate.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-179 | src/services/edService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-180 | src/services/edService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-181 | src/services/edService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-182 | src/services/edService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-183 | src/htmlUde/sessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-184 | src/htmlUde/sessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-185 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-186 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-187 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-188 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-189 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-190 | src/components/ed/Editor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-191 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-192 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-193 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-194 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-195 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-196 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-197 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-198 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-199 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-200 | src/components/ed/extensions/paginationViewportAnchor.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-201 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-202 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-203 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-204 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-205 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-206 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-207 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-208 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-209 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-210 | src/components/ed/pptx/canvasMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-211 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-212 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-213 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-214 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-215 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-216 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-217 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-218 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-219 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-220 | src/components/ed/html/htmlSourceSync.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-221 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-222 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-223 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-224 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-225 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-226 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-227 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-228 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-229 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-230 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-231 | src/components/ed/pptx/SlideshowOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-232 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-233 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-234 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-235 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-236 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-237 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-238 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-239 | src/components/ed/extensions/ResizableImage.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-240 | src/services/edDraft.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-241 | src/services/edDraft.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-242 | src/services/edDraft.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-244 | src/services/edDraft.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-243 | src/services/edDraft.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-245 | src/services/edBlockOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-246 | src/services/edBlockOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-247 | src/services/edBlockOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-248 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-249 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-250 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-251 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-252 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-253 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-254 | src/components/ed/extensions/ColumnChart.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-255 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-256 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-257 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-258 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-259 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-260 | src/components/ed/HorizontalRuler.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-261 | src/components/ed/EditorToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-262 | src/xlsxEngine/v2SessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-263 | src/xlsxEngine/v2SessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-264 | src/pptxEngine/v2SessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-265 | src/pptxEngine/v2SessionStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-266 | src/components/ed/OutlinePanel.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-267 | src/components/ed/OutlinePanel.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-268 | src/components/ed/OutlinePanel.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-269 | src/sheet/export/SheetVisualExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-270 | src/sheet/export/SheetVisualExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-271 | src/sheet/export/SheetVisualExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-272 | src/sheet/model/NumFmtEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-273 | src/sheet/model/NumFmtEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-274 | src/sheet/model/NumFmtEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-275 | src/sheet/model/TileCache.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-276 | src/sheet/interaction/AssistTableParse.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-277 | src/sheet/interaction/AssistTableParse.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-278 | src/sheet/model/ConditionalFormatting.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-279 | src/sheet/model/ConditionalFormatting.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-280 | src/sheet/interaction/XlsxProposalSummary.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-281 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-282 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-283 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-284 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-285 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-286 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-287 | src/components/ed/markdown/markdownCodec.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-288 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-289 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-290 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-291 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-292 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-293 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-294 | src/components/ed/pptx/textEditMath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-295 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-296 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-297 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-298 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-299 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-300 | src/components/ed/extensions/verticalTextLayout.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-301 | src/components/ed/extensions/SelectionPersistExtension.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-302 | src/services/edStyleOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-303 | src/services/edStyleOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-304 | src/services/edStyleOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-305 | src/services/edStyleOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-306 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-307 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-308 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-309 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-310 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-311 | src/services/edShapeModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-312 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-313 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-314 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-315 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-316 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-317 | src/services/edObjectActions.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-318 | src/services/edTableOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-319 | src/services/edTableOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-320 | src/services/edTableOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-321 | src/services/edTableOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-322 | src/htmlUde/inspectorRuntime.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-323 | src/htmlUde/inspectorRuntime.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-324 | src/htmlUde/inspectorRuntime.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-325 | src/htmlUde/inspectorRuntime.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-326 | src/services/pinyinHelper.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-327 | src/services/pinyinHelper.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-328 | src/services/pinyinHelper.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-329 | src/services/pinyinHelper.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-330 | src/services/pinyinHelper.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-331 | src/components/ed/extensions/TocBlock.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-332 | src/components/ed/extensions/TocBlock.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-333 | src/components/ed/extensions/TocBlock.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-334 | src/docxUde/blockAndObjectOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-335 | src/docxUde/blockAndObjectOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-336 | src/docxUde/blockAndObjectOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-337 | src/docxUde/blockAndObjectOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-SHEET-338 | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-SHEET-339 | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-SHEET-340 | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-SHEET-341 | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-SHEET-342 | src/components/ed/sheet/overlays/FloatingChartLayer.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-343 | src/services/edVisualRender.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-344 | src/components/ed/CommentsPanel.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-345 | src/components/ed/FunctionPlotDialog.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-346 | src/components/ed/FunctionPlotDialog.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-347 | src/components/ed/extensions/BlockIdExtension.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-348 | src/components/ed/extensions/BlockIdExtension.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-349 | src/components/ed/extensions/BlockIdExtension.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-350 | src/components/ed/zoom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-351 | src/components/ed/zoom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-352 | src/components/ed/zoom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-353 | src/components/ed/zoom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-354 | src/docxUde/queryEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-355 | src/docxUde/queryEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-356 | src/docxUde/queryEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-357 | src/docxUde/queryEngine.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-358 | src/docxUde/styleCascade.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-359 | src/docxUde/styleCascade.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-360 | src/docxUde/styleCascade.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-361 | src/docxUde/styleCascade.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-362 | src/htmlUde/parseMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-363 | src/htmlUde/parseMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-364 | src/htmlUde/parseMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-365 | src/htmlUde/parseMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-366 | src/services/edTableCommands.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-367 | src/services/edTableCommands.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-368 | src/components/ed/noteSettings.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-369 | src/components/ed/noteSettings.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-370 | src/components/ed/noteSettings.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-371 | src/store/edStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-372 | src/store/edStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-373 | src/store/edStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-374 | src/components/ed/HeaderFooterRichEditor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-375 | src/components/ed/HeaderFooterRichEditor.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-376 | src/components/ed/PageThumbnailCard.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-377 | src/components/ed/PageThumbnailCard.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-378 | src/components/ed/extensions/TableCellShading.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-379 | src/components/ed/extensions/TableCellShading.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-380 | src/components/ed/extensions/TableCellShading.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-381 | src/components/ed/pptx/syncGuards.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-382 | src/components/ed/pptx/syncGuards.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-383 | src/components/ed/pptx/syncGuards.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-384 | src/docxUde/charIndexMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-385 | src/docxUde/charIndexMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-386 | src/docxUde/charIndexMap.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-387 | src/docxUde/projector.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-388 | src/docxUde/projector.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-389 | src/docxUde/projector.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-390 | src/htmlUde/vault.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-391 | src/store/outlineStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-392 | src/store/outlineStore.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-393 | src/components/ed/editorHostRegistry.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-394 | src/components/ed/editorHostRegistry.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-395 | src/components/ed/extensions/FontSize.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-396 | src/components/ed/extensions/FontSize.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-397 | src/components/ed/extensions/prosemirrorPerf.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-398 | src/components/ed/extensions/prosemirrorPerf.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-399 | src/services/edFunctionPlot.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-400 | src/services/edFunctionPlot.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-401 | src/ooxmlShared/custgeom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-402 | src/ooxmlShared/custgeom.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-403 | src/services/edLayoutSections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-404 | src/services/edLayoutSections.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-405 | src/services/xlsxService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-406 | src/services/xlsxService.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-407 | src/services/edHeadlessPm.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-408 | src/docxUde/sideDomains.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-409 | src/docxUde/spanOps.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-410 | src/components/ed/pptx/types.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-411 | src/components/ed/pptx/types.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-412 | src/components/ed/pptx/aiPrompts.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-413 | src/components/ed/pptx/aiPrompts.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-414 | src/components/ed/pptx/outlineMarkdown.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-415 | src/components/ed/pptx/outlineMarkdown.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-416 | src/components/ed/pptx/elementMatch.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-417 | src/components/ed/pptx/incrementalPreview.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-418 | src/docxUde/fingerprint.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-419 | src/components/ed/extensions/OoxmlNativeAttrsExtension.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-420 | src/components/ed/extensions/MathNode.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-421 | src/components/ed/extensions/paginationFastPath.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-422 | src/components/ed/insertGalleryPresets.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-423 | src/components/ed/unsavedChangesModel.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-424 | src/components/ed/sheet/ribbon/types.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-425 | src/htmlUde/officePresets.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-426 | src/htmlUde/officePresets.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-427 | src/components/ed/RibbonContextualTabs.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-428 | src/components/ed/StylesGalleryDock.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-429 | src/components/ed/VisualDiagramDialog.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-430 | src/components/ed/sheet/overlays/FormulaAutocomplete.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-431 | src/components/ed/sheet/overlays/FormulaAutocomplete.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-432 | src/components/ed/pptx/PptxRibbon.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-433 | src/services/edGeoMapRender.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-434 | src/components/ed/exportTargets.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-435 | src/components/ed/pptx/PptxInlineAiPopover.tsx | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-436 | src/components/ed/extensions/EmbeddedComponent.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-437 | src/components/ed/extensions/EmbeddedComponent.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-438 | src/components/ed/extensions/ObjectSelection.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-439 | src/components/ed/extensions/ObjectSelection.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-440 | src/components/ed/html/htmlExport.ts | VALID_EMPTY | 否 |
| UTIL-ED-ED-EDIT-441 | src/components/ed/richDocDiffAdapter.ts | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-001 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-002 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-003 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-004 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-005 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-ENT-CLOUD-INVOKE-006 | src/components/settings/BillingSettingsView.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-001 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-002 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-003 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-004 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-005 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-006 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-007 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-008 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-009 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-010 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-011 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-012 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-013 | src/components/prv/pptx-parser/placeholder.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-014 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-015 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-016 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-017 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-018 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-019 | src/components/prv/pptx-parser/theme.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-020 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-021 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-022 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-023 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-024 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-025 | src/components/prv/pptx-parser/xml-utils.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-026 | src/components/prv/pptx-parser/color.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-027 | src/components/prv/pptx-parser/color.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-028 | src/components/prv/pptx-parser/color.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-029 | src/components/prv/pptx-parser/color.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-030 | src/components/prv/pptx-parser/notes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-031 | src/components/prv/pptx-parser/notes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-032 | src/components/prv/pptx-parser/parse.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-033 | src/components/prv/pptx-parser/parse.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-034 | src/components/prv/pptx-parser/parse.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-035 | src/components/prv/pptx-parser/parse.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-036 | src/components/prv/pptx-parser/table-style.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-037 | src/components/prv/pptx-parser/table-style.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-038 | src/components/prv/pptx-parser/table-style.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-039 | src/components/prv/pptx-parser/chart.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-040 | src/components/prv/pptx-parser/chartex.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-041 | src/components/prv/pptx-parser/scan.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-042 | src/components/prv/pptx-parser/table-grid.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-043 | src/components/prv/pptx-parser/dgm-hier.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-044 | src/components/prv/pptx-parser/dgm-hier.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-045 | src/components/prv/pptx-parser/embedded-fonts.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-046 | src/components/prv/pptx-parser/embedded-fonts.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-047 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-048 | src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-049 | src/components/prv/pptx-parser/vendor/mtx/ctf.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-050 | src/components/prv/pptx-parser/vendor/mtx/ctf.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-051 | src/components/prv/pptx-parser/vendor/mtx/index.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-052 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-053 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-054 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-055 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-056 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-057 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-058 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-059 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-060 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-061 | src/components/prv/pptxSlideRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-062 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-063 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-064 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-065 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-066 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-067 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-068 | src/components/prv/pptx-renderer/svgFills.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-069 | src/components/prv/pptxChartRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-070 | src/components/prv/pptxChartRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-071 | src/components/prv/pptxChartRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-072 | src/components/prv/pptxChartRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-073 | src/components/prv/pptxChartRenderer.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-074 | src/components/prv/chartDisplayRender.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-075 | src/components/prv/pptxPresetShapes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-076 | src/components/prv/pptxPresetShapes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-077 | src/components/prv/pptxPresetShapes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-078 | src/components/prv/pptxPresetShapes.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-079 | src/services/prvService.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-080 | src/components/prv/pptxEngineBridge.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-081 | src/components/prv/docxEngineBridge.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-082 | src/services/tableData.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-083 | src/components/prv/PrvToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-084 | src/components/prv/PrvToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-085 | src/components/prv/PrvToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-086 | src/components/prv/PrvToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-087 | src/components/prv/PrvToolbar.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-088 | src/components/prv/DocxPreview.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-089 | src/components/prv/TablePreview.tsx | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-090 | src/components/prv/pptx-renderer/fontAliases.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-091 | src/components/prv/pptx-parser/zip.ts | VALID_EMPTY | 否 |
| UTIL-PRV-PRV-VIEW-092 | src/components/prv/pptx-parser/zip.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-001 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-002 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-003 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-004 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-005 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-006 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-007 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-008 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-009 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-010 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-011 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-012 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-013 | src/services/referencePayload.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-014 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-015 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-016 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-017 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-018 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-019 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-020 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-021 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-022 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-023 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-024 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-025 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-026 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-027 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-028 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-029 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-030 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-031 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-032 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-033 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-034 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-REF-REF-INJECT-035 | src/services/agTurnProjector.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-001 | src/services/surfaces/domPrimitives.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-002 | src/services/surfaces/domPrimitives.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-003 | src/services/surfaces/domPrimitives.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-004 | src/services/surfaces/domPrimitives.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-005 | src/services/surfaces/domPrimitives.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-006 | src/services/ipcClient.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-007 | src/services/ipcClient.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-008 | src/services/ipcClient.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-009 | src/store/layoutStore.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-010 | src/store/layoutStore.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-011 | src/services/pageGeometry.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-012 | src/services/surfaceRenderContract.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-013 | src/services/surfaceRenderContract.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-014 | src/services/surfaces/docxSurface.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-015 | src/services/surfaces/domPageNodesSurface.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-016 | src/services/surfaces/flowSliceSurface.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-017 | src/services/surfaces/htmlCanvasSurface.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-018 | src/services/surfaces/xlsxSheetSurface.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-019 | src/services/surfaceRenderContract.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-020 | src/services/uiAgentBridgeUde.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-021 | src/services/uiAgentBridgeUde.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-022 | src/services/visualCapture.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-023 | src/store/themeStore.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-024 | src/offscreen/OffscreenRendererApp.tsx | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-025 | src/offscreen/OffscreenRendererApp.tsx | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-026 | src/services/layoutAuditProbe.ts | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-UI-BRIDGE-027 | src/components/shell/UiSpotlightOverlay.tsx | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-028 | src/components/settings/SettingsPlaceholders.tsx | VALID_EMPTY | 否 |
| UTIL-SYS-SYS-ACTION-BUS-029 | src/components/settings/SettingsPlaceholders.tsx | VALID_EMPTY | 否 |
| UTIL-WS-WS-FS-001 | src/components/ws/FileTree.tsx | VALID_EMPTY | 否 |
| UTIL-WS-WS-FS-002 | src/components/ws/FileTree.tsx | VALID_EMPTY | 否 |

### 标注延期汇总

（暂无有效标注延期记录）
