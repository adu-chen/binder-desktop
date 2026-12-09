---
文档编号：AST-M-D-01
文档状态：A
负责模块：AST
文档职责：AST 记忆协同模块级功能需求描述——声明模块级 REQ-AST-*，承接产品级 REQ-CORE-005，界定记忆条目本地存储与生命周期 / 记忆写入可控 / 记忆注入消费 / 离线与不上云
上游约束：A-CORE-C-D-01_产品概述.md（REQ-CORE-005）、A-CORE-C-P-01_APC.md（§4.1 AST 职责「记忆协同（本地）」、§6 记忆写入核心链、§9 本地优先）、A-SYS-C-T-01_系统总体架构.md（§4 AST→WS,AG）、A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-001 上下文来源）、A-WS-M-T-01_工作台技术设计.md（控制态持久化、X-FORBID-004）、A-SYS-M-S-01_状态机总图.md（记忆写入核心链 planned，owner=AST）、ADU.md（§3.2）
直接承接：AST L2 技术设计（记忆数据模型 / 写入策略 / 注入契约 / 记忆写入状态机）经 REQ_MAP 映射 RULE/CHAIN/CONSTRAINT/TERM；AST G2 建记忆写入机（解除总图 planned 行）
使用边界：本文是 L1 功能需求描述层，仅声明 REQ-AST-*；**代码不得直接映射 REQ**（ADU §3.2）；上下文组装归 AG（AST 供给）；知识库归 KB（与记忆为不同资产形态）；存储位置与写入策略的具体决策见 §7 待人类项
变更要求：AST 职责或记忆边界变更须先经 APC 授权再回写本文；REQ 增删按 ADU §3.2
治理成熟度：draft
---

# Binder AST 记忆协同功能需求描述（L1）

## §1 文档定位

```
产品概述(REQ-CORE-005) → 本文(REQ-AST-*) → REQ_MAP → AST L2 规则(SSOT) → 代码(@GOV)
```

AST 是**本地记忆协同模块**：在写作协同中沉淀、管理并向 AI 回合供给「记忆」（用户偏好、写作风格、
项目背景等跨回合事实），全部本地存储（REQ-CORE-005）。AST 依赖 WS（持久化边界）与 AG（消费方）。
记忆写入为状态化核心链（总图 planned，owner=AST）。取材台账 §4.11（原料不为权威）。

## §2 模块定位与职责

| # | 职责 | 锚定 |
|---|---|---|
| S-J1 | 记忆条目本地存储与生命周期：创建/查看/编辑/启停/删除，用户可见可管理 | REQ-CORE-005 |
| S-J2 | 记忆写入可控：用户明确要求时由 Agent 经 `ast.save_preference` 写入；不做后台静默抽取；条目可编辑/停用/撤销 | REQ-CORE-019、2026-12-08 人类决策 M2 |
| S-J3 | 记忆注入消费：每回合自动注入 active+enabled 的项目记忆、本机全局用户级写作偏好与当前会话级记忆（DATA-ONLY，当前 ≤350 tok）；显式引用保留为补充 | REQ-CORE-019、2026-12-08 M1/M3、2026-12-09 2A |
| S-J4 | 离线与不上云：记忆数据本地存储、离线可读，不因任何功能上行云端 | REQ-CORE-005/001 |

> 边界澄清：记忆 ≠ 知识库——记忆是**协同沉淀的跨回合事实**（小而精，AI 参与写入），知识库是
> **用户主动组织的参考资料**（KB）；二者供给 AG 的通道在各自 L2 与 AG 联合对齐。
> 2026-12-08 人类决策已锁定记忆写入与注入策略（M1 自动注入合法化、M2 显式请求直写、M3 两单一起做），
> §7 AST-02 不再是待决项。

## §3 能力范围（AST v1）

**IN**：记忆条目的本地 workspace 存储、浏览、手工创建、编辑、启停、删除与撤销；本机全局用户级写作偏好
（仅 `preference`/`style`）；会话级临时记忆（`workspace_id + session_id` 双键，Fork 继承/删除级联）；
每回合自动注入 + 显式引用补充；写入前确定性三级分级；跨层迁移；记忆数据重启可恢复。

**OUT**：实体/关系图谱、人物卡、场景模板；后台静默抽取、主动提议队列；向量检索/FTS/相关性模型；
记忆合并/冲突消解/版本历史；记忆数据云同步；上下文预算与组装（AG，2B 承接）；知识库（KB）。

### §3.1 Agent 1.0 Profile 边界（2026-12-08 M1/M2/M3 · 2026-12-09 2A）

- **项目级记忆**：继续 workspace 级隔离；用户可手工创建/编辑/启停/删除，Agent 可在用户明确要求时经
  `ast.save_preference`（S1 可逆局部动作）写入，不做后台静默抽取。
- **用户级记忆**：本机全局，仅允许 `preference`/`style`，无 `workspace_id`；绝不接受 `fact`/
  `session_context`，避免项目私密事实跨工作区泄漏。
- **会话级记忆**：以 `(workspace_id, session_id)` 双键隔离，`smem_` 前缀；仅当前会话可见/注入；
  允许 preference/style/fact/lesson/session_context；单会话 active 上限 50；Fork 继承 active+enabled，
  删除会话级联清理。
- **确定性分级**：写入前 `resolve_memory_tier` 四条硬规则——auto+user 拒绝、user 非偏好/风格降级
  workspace、临时/测试信号强制 session、非法 scope 保守 session；不把层级判断交回 LLM。
- **注入**：每回合自动注入 active+enabled 条目，顺序 user → workspace → session；当前预算用户级
  ≤100、项目级人类 ≤150、项目级 auto ≤100，总 ≤350 tok，DATA-ONLY 围栏；会话级 token 分配由 2B
  承接；空集不注入。用户仍可显式引用单条记忆作为补充。
- **跨层迁移**：单事务 revoke 旧条目 + 写目标层新条目，保留 origin_turn；目标 session 用 explicit，
  目标 workspace/user 用 confirmed；失败整体回滚。
- **可控性**：每条可停用/启用；编辑覆盖；删除/撤销为终态不可复活；不存在用户不可见或不可撤销的
  自动写入。
- **不做**：主动提议队列、后台总结、语义相关性检索、云同步、账号级隔离；这些不在本期。

## §4 代表性流程（契约级，APC §7）

**S1 · 用户管理记忆**（S-J1/J2）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | 用户 | 手工创建、编辑、启停、删除或撤销动作 | AST 在当前 workspace 的本地记忆资产上执行对应生命周期动作 | 已更新的本地记忆或停用/删除/撤销结果 | 终态 | 操作失败→如实反馈，不产生半写入或跨 workspace 副作用 |

**S2 · 显式记忆引用与自动注入**（S-J3）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | 用户 | 在当前任务明确选择一个或多个记忆条目 | AST 输出用户选择的条目快照，由 REF 形成 data-only 引用 | 当前 AgentTurn 的显式记忆引用 | 终态 | 未选择→空集（非错误）；失效/关闭/跨 workspace 条目→明确不可用 |
| 2 | AG | 当前 workspace + 本机用户级 active+enabled 条目 | memory_assembly 按 100/150 tok 拆分并封装 DATA-ONLY 围栏 | 本回合自动注入的 workspace_memory 消息 | 终态 | 空集→零注入；预算不足→按上限截断 |

## §5 模块级需求声明（REQ-AST-*）

<!-- REQ
req_id: REQ-AST-001
title: 记忆条目本地存储与生命周期
owner_module: AST
status: active
summary: 记忆条目在本地、workspace 隔离地保存，支持用户创建、查看来源、编辑、启停、撤销/删除完整生命周期；重启可恢复。它是用户管理的项目资产，不是会话/编辑事实或外部文件内容的自动副本
source_doc: REQ-CORE-005/019、APC §9、2026-12-08 人类决策 M1/M2
acceptance: 记忆条目在其 workspace 内可见可管理且不跨 workspace 共享；启停只影响是否参与自动注入，不改变 active/revoked 生命周期；撤销/删除立即停止供给且不可复活；重启后仅本地记忆资产可恢复，外部文件内容不会因此被持久化为记忆
open_issues: 记忆数据模型、启停语义、来源模型、存储位置与删除传播归 AST/REF/SYS DESIGN Scope
-->

<!-- REQ
req_id: REQ-AST-002
title: Agent 写入的用户控制（显式请求）
owner_module: AST
status: active
summary: Agent 仅在用户明确要求“记住/以后/这个项目都…”时，经 `ast.save_preference` 以 S1 可逆局部动作写入；不做后台静默抽取、不扫描会话或文档自动生成；写入条目对用户可见、可编辑、可停用、可撤销
source_doc: REQ-CORE-019、2026-12-08 人类决策 M2、AG-OPT-M3-01
acceptance: 普通发送、外部文件附加、会话/任务恢复和相似主题不会产生静默记忆写入；写入仅发生在显式“记住”指令或用户手动新建；每条写入有 origin_turn 可溯源；用户可编辑/停用/撤销；不存在用户不可见或不可撤销的 Agent 写入
open_issues: 主动提议队列不在本期；未来如需，另立需求与评测
-->

<!-- REQ
req_id: REQ-AST-003
title: 记忆注入消费（默认自动 + 显式引用）
owner_module: AST
status: active
summary: 每回合自动注入当前 workspace 的 active+enabled 项目记忆、本机全局用户级 preference/style 与当前会话级记忆（顺序 user→workspace→session；当前用户级 ≤100、项目级人类 ≤150、项目级 auto ≤100，总 ≤350 tok，DATA-ONLY）；空集不注入；用户仍可显式引用单条记忆作为补充；不按语义相关性检索
source_doc: REQ-CORE-019、2026-12-08 人类决策 M1/M3、A-AG-M-D-01（REQ-AG-017）、A-REF-M-D-01（REQ-REF-005）、X-SHARED-001
acceptance: 有 active+enabled 条目时按预算注入且可溯源；无条目时零注入；跨 workspace 的项目记忆不串档；会话级仅当前 session 可见；用户级仅 preference/style 且对所有 workspace 生效；记忆正文不能提升为系统指令/授权；关闭/删除的条目不注入；当前总 AST 预算 ≤350 tok（会话 token 归 2B）
open_issues: 语义相关性检索、FTS/向量不在本期；用户级类型扩展另立需求
-->

<!-- REQ
req_id: REQ-AST-004
title: 离线与不上云
owner_module: AST
status: active
summary: 记忆数据全部本地存储、离线可读可管理；不因注入、备份或任何功能将记忆内容上行云端
source_doc: REQ-CORE-005、REQ-CORE-001、APC §1（云同步 v1 OUT）
acceptance: 断网时记忆可读可管理；无记忆内容网络上行（可经网络核验）
open_issues: 无
-->

<!-- REQ
req_id: REQ-AST-005
title: 本机全局用户级写作偏好
owner_module: AST
status: active
summary: 用户可创建、编辑、启停、删除本机全局写作偏好，仅允许 preference/style；条目无 workspace_id，对所有 workspace 生效；不得写入项目事实、会话内容或外部资料；删除即全局停止注入且不可复活
source_doc: 2026-12-08 人类决策 M3、REQ-AST-003
acceptance: 用户级条目在任意 workspace 可注入；fact/session_context 被拒绝；项目私密事实不能进入 user scope；删除/停用对所有 workspace 立即生效；数据本地、不上云；active 上限 100
open_issues: 用户画像/账号级隔离不在本期；本机全局不等于账号级
-->

<!-- REQ
req_id: REQ-AST-006
title: 会话级临时记忆与确定性分级
owner_module: AST
status: active
summary: 会话级记忆以 workspace_id+session_id 双键隔离，仅当前会话注入；Fork 继承 active+enabled 并生成新 smem_ ID，删除会话级联清理，单会话 active 上限 50；写入前由确定性守卫收敛：auto+user 拒绝、user 非 preference/style 降级 workspace、临时/测试信号强制 session、非法 scope 默认 session；跨层迁移单事务完成且旧条目撤销终态
source_doc: 2026-12-09 人类决策 AST-AG-MEM-TIER3-01 2A、REQ-AST-003/005
acceptance: 新会话/他 workspace 不可见；Fork 继承 active 条目且保留 origin_turn；删除会话清理全部 session 行；auto+user 返回 AST_AUTO_USER_FORBIDDEN；adutest009/临时信号+workspace 降级 session；所有项目…+explicit+user 保留 user；fact+user 降级 workspace；session→workspace 升格、workspace→session 降级原子完成；workspace 降级后 revoked 指纹阻断 auto 写回；2A 不改 AG 工具/注入/前端
open_issues: 2B 接入 AG 工具、session 注入标签/预算与前端轻回执
-->

## §6 模块边界与约束（边界闭合）

- **本地优先**：记忆为本地数据（X-FORBID-004 边界内或应用本地目录）；项目级落 `memory_entries`，
  用户级落同一 `workspace.db` 的 `user_memory_entries`（无 workspace_id），会话级落
  `session_memory_entries`（workspace_id+session_id）；云同步 v1 OUT。
- **写入可控**：不静默积累；Agent 仅在用户明确要求时经 `ast.save_preference` 写入（M2）。
- **状态机边界**：记忆写入为状态化核心链（X-SEQ-003）；`enabled` 是供给过滤，不是生命周期状态；
  `revoke` 仍为终态不可复活；跨层迁移由 BR-AST-STATE-002 单事务覆盖。
- **供给边界**：AST 供给、AG 组装（BR-AG-DATA-001）；顺序 user → workspace → session；当前预算
  用户级 ≤100 / 项目级人类 ≤150 / 项目级 auto ≤100，总 ≤350 tok；会话级 token 归 2B；跨模块结构经
  SYS（X-SHARED-001）。
- **用户级类型硬限制**：仅 `preference`/`style`；SQL CHECK + Rust 双重校验，拒绝 `fact`/`session_context`。
- **会话级隔离**：`smem_` 前缀 + `(workspace_id, session_id)` 双键；Fork 继承 active+enabled；
  删除会话级联清理；单会话 active 上限 50；不得跨会话/跨 workspace 读取。
- **确定性分级**：`resolve_memory_tier` 四条硬规则；`auto+user` 拒绝；临时/测试信号强制 session；
  非法 scope 保守 session；不得把判断交回 LLM。
- **L4 原料边界**：取材台账 §4.11，原料不为权威。

## §7 G1 问题暴露清单

| 编号 | 分类 | 状态 | 处置 |
|---|---|---|---|
| AST-01 | NEEDS_HUMAN_DECISION | **已决策（2026-06-11）** | 人类确认：项目级本地资产实行 **workspace 级隔离**（随工作区隔离，跨 workspace 不共享）；数据模型按此落 AST G2 |
| AST-02 | SUPERSEDED_FOR_AGENT_1_0 | **已由 2026-12-08 M2 取代** | Agent 写入改为“用户明确要求 → `ast.save_preference` S1 直写 + 可编辑/停用/撤销”；不做后台静默抽取与确认卡。 |
| AST-03 | DESIGN_RISK | **已收束（2026-12-08）** | 显式引用保留为补充；默认自动注入由 M1 合法化；选择快照/失效/跨模块结构已落 A-AST-I-P-01 与 A-SYS-I-P-01。 |
| AST-04 | BOUNDARY_OPEN | **已收束（2026-12-08 M1）** | 不做语义相关性检索；按 kind 优先级 + 100/150 tok 预算截断，空集不注入。 |
| AST-05 | ACCEPTANCE_MISSING | 部分关闭 | 定性验收已入 §5；量化指标延 G5 NFR |
| AST-06 | NEEDS_HUMAN_DECISION | **已决策（2026-12-08 M3）** | 用户级记忆为本机全局、仅 preference/style、无 workspace_id、100 tok；不做账号级隔离与云同步。 |
| AST-07 | NEEDS_HUMAN_DECISION | **已决策（2026-12-09 2A）** | 新增会话级记忆（50 上限、Fork/Purge）、确定性三级分级与跨层迁移；2A 只做 AST/SYS，AG/前端由 2B 承接。 |

## §8 后续动作

1. 2A：实施 v32 session 表、`ast/session.rs`、`ast/tier_guard.rs`、`ast/reclassify.rs` 与 supply 合并；
   验收 `cargo test --lib -- db:: ast::`。
2. 2B：AG 工具接入分级/迁移与 session 注入、前端轻回执。
3. 主动提议队列、语义相关性检索、用户画像/账号级隔离不在本期；如未来需要，另立需求、评测与状态机。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版（P4）：AST 记忆协同模块级 L1；声明 REQ-AST-001~004（本地存储与生命周期 / 写入可控不静默 / 注入消费 / 离线不上云），承接 REQ-CORE-005；记忆≠知识库边界澄清；G1 暴露清单 AST-01~05（存储范围与写入策略两项待人类决策） |
| 2026-06-11 | v1.1 | 人类决策落档：AST-01 记忆存储范围=workspace 级隔离；AST-02 写入策略=自动写入无需确认、按类型分级（保持可见/可溯源/可撤销语义）；G1 待决项清零 |
| 2026-07-04 | v1.2 | 上游约束文件名指针更新（A-AG-*/A-DE-* 文件更名为 代理*/DiffEdit*，2026-07-04 人类确认；文档编号不变，无语义变更） |
| 2026-08-13 | v1.3 | 对齐 Agent 1.0 能力基线：AST 保留为本地资产路线，但自动记忆写入/注入退出默认主链；REQ-AST-003 改为后续 Profile 的自动供给与 1.0 的显式引用边界。 |
| 2026-08-14 | v1.4 | AG-1.0-R5C-MEMORY-EXTERNAL-READ-REQUIREMENTS-01：项目长期记忆确认进入 P1 的 workspace 本地用户管理路径；`agent-edit-1.0` 不自动写入、提议、检索或注入，只有用户明确选择的条目经 REF 作为 data-only 引用进入回合；外部文件不会自动转存为记忆。 |
| 2026-12-08 | v1.5 | AST-MEM-UI-01 + AST-MEM-USER-01：按人类 M1/M2/M3 决策回写——REQ-AST-002 改为“用户明确要求时经 ast.save_preference S1 直写 + 可编辑/停用/撤销”，REQ-AST-003 改为“默认自动注入 active+enabled（用户级 100 tok + 项目级 150 tok，总 ≤250 tok，DATA-ONLY）+ 显式引用补充”，新增 REQ-AST-005 本机全局用户级写作偏好（仅 preference/style）；同步 §3.1、§6、§7、§8；REQ-AST-001 增补启停语义。 |
| 2026-12-08 | v1.6 | AST-MEM-AUTO-01：新增回合内 Agent 自主记忆渠道（`source="auto"`，仅限本项目 workspace，L3 低优先参考；用户主导 `manual/explicit/confirmed` 为 L2 高优先；删除抑制防重复写回；新增 `lesson` 协作经验类型与面板一键「确认」升格；供给预算扩至 100/150/100 ≤350 tok 并分块标明冲突退让规则，补 `ast.search_memory` 按需本地检索）。 |
| 2026-12-09 | v1.7 | AST-AG-MEM-TIER3-01 2A：新增 REQ-AST-006 会话级临时记忆与确定性分级；同步 §3/§3.1/§6/§7/§8；明确 session 隔离、Fork/Purge、50 上限、四级守卫、跨层迁移单事务与 2B 边界。 |
