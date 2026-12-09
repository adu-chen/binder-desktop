---
文档编号：AST-M-T-01
文档状态：A
负责模块：AST
文档职责：AST 记忆协同模块级 L2 技术设计（规则 SSOT）——记忆条目模型与 workspace 级隔离（2026-06-11 人类决策）、自动写入与类型分级（2026-06-11 人类决策）、可见可溯源可撤销语义、注入供给契约；承接 REQ-AST-001~004
上游约束：A-AST-M-D-01_记忆协同功能需求描述.md（REQ-AST-001~004、AST-01/02 已决策）、A-CORE-C-P-01_APC.md（§4.1/§6/§9）、A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-001 消费、AgentTurn 溯源）、A-WS-M-T-01_工作台技术设计.md（控制态持久化、X-FORBID-004）、A-SYS-I-P-01_数据结构定义.md（BR-SYS-PERSIST-001、X-SHARED-001）、A-SYS-M-S-01_状态机总图.md（记忆写入核心链）、ADU.md（§3）
直接承接：本文 RULE/CHAIN/TERM 为 AST 规则 SSOT；SM-AST-01 在 A-AST-M-S-01 定义并登记总图；供给契约对接 AG（与 REF/KB 同为上下文来源）
使用边界：本文是 AST 规则 SSOT；不组装上下文（AG）、不持久化基建（经 WS workspace.db 扩展）、不做知识库（KB）；类型分级的具体参数（注入优先级数值/保留期时长）延实现期；状态机内部归 A-AST-M-S-01
变更要求：写入策略语义变更须先经 APC/人类授权（产品关键决策）；记忆类型清单变更回写本文；供给结构进入实现前登记 A-SYS-I-P-01（X-SHARED-001）；TERM 一经 term_ref 引用其 en 不可更改
治理成熟度：draft
---

# Binder 记忆协同技术设计（AST · L2 技术设计）

## 0. Terminology Registry

<!-- TERM
term_id: TERM-AST-001
chains: AST-MEMORY
zh: 记忆条目
en: MemoryEntry
forbidden: 记忆点, 记忆项, 记忆片段, memory条目
-->
AST 沉淀的跨回合事实单元：含类型（分级依据）、内容、来源回合（AgentTurn 溯源）、状态
（active/revoked）、启停（enabled，仅供给过滤）；workspace 级隔离存储，可见、可编辑、可停用、
可撤销（REQ-AST-001/002）。

<!-- TERM
term_id: TERM-AST-002
chains: REF-INJECT, AST-MEMORY
zh: 显式项目记忆引用
en: MemorySelectionRef
forbidden: 记忆引用, 记忆选择, 记忆注入引用, 记忆条目引用, 记忆选中项
-->
用户管理的 workspace 本地项目记忆条目，经用户明确选择以 data-only 引用进入当前回合；显式引用是
自动注入的补充，不代表自动注入关闭；普通发送、附件、会话/编辑历史不自动转存为记忆；跨会话不串
选择事实（A-SYS-I-P-01 §3.1，BR-SYS-DATA-007）。

<!-- TERM
term_id: TERM-AST-003
chains: AST-MEMORY, AG-TURN
zh: 用户级写作偏好
en: UserMemoryEntry
forbidden: 全局记忆, 跨项目记忆, 用户画像记忆
-->
本机全局的写作偏好条目：无 `workspace_id`，仅允许 `preference`/`style`，对所有 workspace 生效；
用于跨项目连续性，不承载项目事实、会话内容或外部资料；删除/撤销即全局停止注入且不可复活
（REQ-AST-005、BR-AST-DATA-003）。

<!-- TERM
term_id: TERM-AST-004
chains: AST-MEMORY, AG-TURN
zh: 会话级记忆
en: SessionMemoryEntry
forbidden: 临时记忆, 会话记忆条目, session memory
-->
`(workspace_id, session_id)` 双键隔离的临时约定条目：含 `smem_` 前缀、类型、内容、来源回合、
`source_tier`、状态与启停；仅当前会话可见/注入，Fork 继承 active 条目，删除会话级联清理
（REQ-AST-006、BR-AST-DATA-005）。

<!-- TERM
term_id: TERM-AST-005
chains: AST-MEMORY
zh: 记忆层级
en: MemoryTier
forbidden: 记忆等级, 记忆层级枚举
-->
写入前的确定性分级结果：`session` / `workspace` / `user`；由 `BR-AST-DATA-006` 的四条硬规则
收敛，禁止把层级判断交回 LLM。

## §1 文档定位

```
REQ-CORE-005 → REQ-AST-001~006（AST L1，AST-01/02/06/07 已人类决策）→ 本文（SSOT）→ 代码(@GOV)
本文 →驱动→ A-AST-M-S-01（SM-AST-01 记忆写入机）→登记→ 总图（记忆写入行）
本文供给 →交→ AG（BR-AG-DATA-001 组装）
```

2026-06-11 两项人类决策在本文落为规则：**workspace 级隔离**（§2）、**自动写入 + 类型分级**（§3）。
2026-12-08 人类决策 M1/M2/M3 在本文回写：**默认自动注入合法化**、**Agent 显式请求直写**、
**本机全局用户级偏好（仅 preference/style，100 tok）**。
2026-12-09 人类决策 2A 在本文回写：**会话级记忆**、**确定性三级分级守卫**、**跨层迁移事务**。

## §2 记忆条目模型与 workspace 级隔离（AST-MEMORY）

**MemoryEntry 字段语义**（项目级模型；跨模块供给结构见 §4）：
entry_id（`mem_` 前缀）、workspace_id（所属工作区）、memory_kind（类型，§3 分级依据）、
content（事实内容）、origin_turn（来源回合标识，溯源）、source_tier（manual/explicit/confirmed/auto）、
status（active/revoked）、enabled（1/0，供给过滤，非生命周期状态）、created_at / revoked_at。

**UserMemoryEntry 字段语义**（用户级模型）：
entry_id（`umem_` 前缀）、memory_kind（仅 preference/style）、content、origin_turn、source_tier、
status、enabled、created_at / revoked_at；**无 workspace_id**，结构性保证不按项目误查。

**SessionMemoryEntry 字段语义**（会话级模型）：
entry_id（`smem_` 前缀）、workspace_id、session_id、memory_kind、content、origin_turn、source_tier、
status、enabled、created_at / revoked_at；以 `(workspace_id, session_id)` 双键隔离。

<!-- CHAIN
chain_id: AST-MEMORY
主责模块: AST
status: active
risk_tier: P1
integration_test: deferred: phase-5
-->

<!-- RULE
rule_id: BR-AST-DATA-001
主链路: AST-MEMORY
域: DATA
-->
记忆条目按 **workspace 级隔离**存储（2026-06-11 人类决策）：持久化于该 workspace 的控制态层
（workspace.db 扩展表，遵守 BR-SYS-PERSIST-001 迁移），跨 workspace 不共享、不可见；切换
workspace 即切换记忆集；记忆内容不上行云端（REQ-AST-004）；条目对用户全量可见可管理
（浏览/编辑/启停/删除），删除即生效且不再供给。扩展表列定义已回写 A-SYS-I-P-01（v28）。

## §3 自动写入与类型分级（AST-MEMORY）

**v1 记忆类型基线**（memory_kind，可扩展，扩展须回写本文）：

| 类型 | 语义 | 作用域 | 分级处理 |
|---|---|---|---|
| preference | 用户偏好（行文偏好、禁忌词等） | workspace / user / session | 注入优先级高、长期保留（session 随会话） |
| style | 写作风格特征 | workspace / user / session | 注入优先级高、长期保留（session 随会话） |
| fact | 项目/作品背景事实（设定、人物、进度） | workspace / session | 注入优先级中、随项目/会话存续 |
| lesson | 协作经验/教训（AST-MEM-AUTO-01） | workspace / session | 注入优先级中、随项目/会话存续 |
| session_context | 短时协同上下文 | 仅 session | 注入优先级低；随会话删除/Fork 继承 |

<!-- RULE
rule_id: BR-AST-STATE-001
主链路: AST-MEMORY
域: STATE
-->
记忆写入采用**用户明确请求时直写**（2026-12-08 人类决策 M2）：Agent 仅在用户明确说“记住/以后/
这个项目都…”时经 `ast.save_preference` 写入；不做后台静默抽取、不扫描会话或文档自动生成。每条写入
满足可控三要素：**可见**（面板可感知）、**可溯源**（origin_turn）、**可撤销**（revoke 即不再供给，
撤销不可复活、重新沉淀为新条目）；不得写入无类型、无来源的条目。**编辑、启停是管理操作，不是
SM-AST-01 生命周期转移**；`enabled` 只影响供给，不改变 active/revoked 状态；`revoke` 仍为终态。
状态转移归 SM-AST-01（A-AST-M-S-01）。

## §4 注入供给契约（AST-MEMORY）

<!-- RULE
rule_id: BR-AST-DATA-002
主链路: AST-MEMORY
域: DATA
-->
记忆供给必须满足：仅供给 `active AND enabled=1` 的条目；项目级仅当前 workspace，用户级为本机全局
且仅 `preference`/`style`，会话级仅当前 `(workspace_id, session_id)`；顺序 **user → workspace → session**，
各桶内部按 `(authority_priority, kind_priority)` 稳定排序；当前预算为用户级 ≤100 tok、项目级人类
≤150 tok、项目级 auto ≤100 tok，总 ≤350 tok；会话级 bucket 的 token 分配由 2B/AG 承接。载荷含
`entry_id` / `memory_kind` / `content` / `origin_turn` / `scope` / `enabled` / `source_tier`
（消费方可溯源并识别作用域）；空集不注入噪声；供给跨模块结构登记 A-SYS-I-P-01（X-SHARED-001，
`MemoryInjection` 基线）。预算与最终组装归 AG（BR-AG-DATA-001）。

<!-- RULE
rule_id: BR-AST-DATA-003
主链路: AST-MEMORY
域: DATA
-->
**用户级写作偏好隔离（UserMemoryEntry）**：用户级条目**无 `workspace_id`**，仅允许
`preference`/`style`（SQL CHECK + Rust 双重校验），拒绝 `fact`/`session_context`；创建/编辑/启停/
删除由用户显式操作；删除/撤销对所有 workspace 立即停止供给且不可复活；不得写入项目事实、会话内容、
外部资料，不得云同步。用户级 `enabled` 仅控制供给，不改变 active/revoked 生命周期。

<!-- RULE
rule_id: BR-AST-DATA-004
主链路: AST-MEMORY
域: DATA
-->
**记忆卫生**：同 `scope + memory_kind + content` 的 active 条目不重复写（命中已有条目返回原
`entry_id` 并标记 `deduped`）；项目级 active 上限 200，用户级 active 上限 100；超限返回明确错误并
提示先清理；编辑不得制造重复；去重/上限不改变撤销终态。

<!-- RULE
rule_id: BR-AST-DATA-005
主链路: AST-MEMORY
域: DATA
-->
**会话级记忆（SessionMemoryEntry）**：以 `(workspace_id, session_id)` 双键隔离，`smem_` 前缀与
`mem_`/`umem_` 严格区分；允许 `preference/style/fact/lesson/session_context`；单会话 active 上限
50、单条 1..=400 字符；仅 `status='active' AND enabled=1` 供给；同会话同 kind 归一化指纹去重，
`auto` 命中已 revoked 指纹静默抑制（不复活）；Fork 仅克隆 active+enabled 条目并生成新 `smem_` ID、
保留 `origin_turn`；删除会话按 `(workspace_id, session_id)` 级联清理。会话级行不得跨会话/跨
workspace 读取。

<!-- RULE
rule_id: BR-AST-DATA-006
主链路: AST-MEMORY
域: DATA
-->
**确定性分级守卫（MemoryTier）**：写入前由纯函数 `resolve_memory_tier` 收敛，零 LLM 成本，四条硬
规则固定顺序：① `source=auto` 且请求 `user` → `AST_AUTO_USER_FORBIDDEN`；② 请求 `user` 且 kind
非 `preference`/`style` → 降级 `workspace`；③ 请求非 `session` 且 `content`/`scope_reason` 命中
临时/测试信号、且均未命中显式长期声明 → 强制 `session`；④ requested_scope 为空/非法 → 保守
`session`。临时/长期词表以 `tier_guard.rs` 常量为 SSOT；不得弱化或把判断交回 LLM。

<!-- RULE
rule_id: BR-AST-STATE-002
主链路: AST-MEMORY
域: STATE
-->
**跨层迁移事务（Reclassify）**：按 `smem_`/`mem_`/`umem_` 前缀定位原条目，拒绝 revoked；目标层
kind 白名单校验（如 `fact`/`lesson` 不得升格 `user`）；在**单事务**内将原条目置 `status='revoked'`
（终态，不可复活），在目标层写入新条目并保留 `origin_turn`；目标 `session` 写
`source_tier='explicit'`（降级保守），目标 `workspace`/`user` 写 `source_tier='confirmed'`。
workspace→session 降级后，原 workspace revoked 指纹继续作为 auto 写回的抑制屏障；任一步失败整体
回滚，不留半写。

### 4.1 显式记忆选择、自动注入、三级分层与 Agent 写入边界（2026-12-08 M1/M2/M3 · 2026-12-09 2A）

| 契约项 | 语义 | 承接 |
|---|---|---|
| 自动注入 | 每回合注入 active+enabled 项目记忆 + 用户级 preference/style + 当前会话级记忆；顺序 user → workspace → session，DATA-ONLY | BR-AST-DATA-002/003/005、REQ-AST-003/006 |
| 显式引用 | 用户可在面板显式引用单条记忆作为补充；不写回 AST、跨会话不串 | TERM-AST-002、BR-SYS-DATA-007 |
| Agent 写入 | 仅用户明确要求时 `ast.save_preference`（S1 直写）；不做静默抽取/确认卡；可见/可编辑/可停用/可撤销 | BR-AST-STATE-001、REQ-AST-002 |
| 三级分层 | 写入前 `resolve_memory_tier` 确定性收敛（auto+user 拒绝、user 类型降级、临时信号强制 session、非法 scope 保守 session） | BR-AST-DATA-006、REQ-AST-006 |
| 会话级隔离 | `(workspace_id, session_id)` 双键；Fork 继承 active；删除会话级联清理；50 上限 | BR-AST-DATA-005、REQ-AST-006 |
| 跨层迁移 | 单事务 revoke 旧 + 写目标层；目标 session explicit、workspace/user confirmed；保留 origin_turn | BR-AST-STATE-002、REQ-AST-006 |
| 编辑/启停 | 用户可编辑内容、单条启停；`enabled` 是供给过滤，不是生命周期状态 | REQ-AST-001、BR-AST-DATA-004 |
| 撤销/删除 | `revoke` 为终态，不可复活；已删除可查看但不可恢复 | BR-AST-STATE-001、BR-AST-DATA-001 |
| 用户级隔离 | 无 `workspace_id`；仅 preference/style；对所有 workspace 生效 | BR-AST-DATA-003、REQ-AST-005 |

## §5 跨模块约束（复用，不新增）

X-SHARED-001（供给结构经 SYS）、X-FORBID-004（workspace 边界）、X-SEQ-003/X-INTER-001
（建机登记）。不新增 CONSTRAINT。

## §6 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-AST-001
target_type: CHAIN
target_id: AST-MEMORY
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-001
target_type: RULE
target_id: BR-AST-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-001
target_type: RULE
target_id: BR-AST-DATA-004
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-002
target_type: RULE
target_id: BR-AST-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-003
target_type: RULE
target_id: BR-AST-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-004
target_type: RULE
target_id: BR-AST-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-005
target_type: RULE
target_id: BR-AST-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-006
target_type: RULE
target_id: BR-AST-DATA-005
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-006
target_type: RULE
target_id: BR-AST-DATA-006
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-AST-006
target_type: RULE
target_id: BR-AST-STATE-002
status: mapped
-->

## §7 测试与验收

- **项目级隔离**（BR-AST-DATA-001）：workspace A 的记忆在 B 不可见不供给；切换即切换记忆集；
  撤销/删除即停；重启完整恢复；无内容上行（网络核验）。
- **写入可控**（BR-AST-STATE-001 / SM-AST-01）：显式请求写入后条目可见、可溯源到回合、可编辑/
  停用；revoke 后不再供给且不可复活；无类型/无来源条目被拒；项目级 `session_context` 新写被拒。
- **供给**（BR-AST-DATA-002/003/005）：仅 `active AND enabled=1`；顺序 user → workspace → session；
  用户级 ≤100、项目级人类 ≤150、项目级 auto ≤100、总 ≤350 tok（session token 归 2B）；revoked/
  已停用不供给；空集不注入噪声；载荷含 `entry_id`/`scope`/`enabled`/`source_tier` 可溯源。
- **用户级隔离**（BR-AST-DATA-003）：无 workspace_id；仅 preference/style；`fact`/`session_context`
  被拒；跨 workspace 可见；删除即全局停；不得云同步。
- **卫生**（BR-AST-DATA-004）：同 scope+kind+content 去重；项目 active 200 / 用户级 100 / 会话 50；
  编辑不得制造重复。
- **会话级隔离**（BR-AST-DATA-005）：同 workspace+session 可见；新会话/他 workspace 不可见；
  Fork 继承 active+enabled 且生成新 `smem_` ID；删除会话级联清理；`auto` 命中 revoked 指纹抑制。
- **确定性分级**（BR-AST-DATA-006）：`adutest009`+workspace → session；`所有项目…`+user → user；
  `auto`+user → `AST_AUTO_USER_FORBIDDEN`；`fact`+user → workspace；非法 scope → session。
- **跨层迁移**（BR-AST-STATE-002）：session→workspace 升格、workspace→session 降级；旧条目 revoked、
  新条目 active、`origin_turn` 保留；workspace 降级后的 revoked 指纹阻断 auto 写回；失败回滚。
- 量化 NFR（筛选延迟）延 G5（AST-05）。

## §8 技术债务与盲区（诚实声明）

- 语义相关性检索、FTS/向量不做；MVP 用 kind 优先级 + 预算截断。
- `session_context` 仅允许写入会话级；会话删除即消失，不做跨会话自动失效。
- 用户画像/账号级隔离不做；用户级记忆为本机全局，非账号级。
- 主动提议队列、后台总结、记忆合并/冲突消解/版本历史不做。
- 用户级内容的项目名泄漏只能靠类型限制 + 创建警示，不做自动检测。
- 2A 只合并 supply 的 session 桶；AG 注入标签/预算/工具暴露由 2B 承接，当前 `memory_assembly`
  仍按 user/project 分桶，session 条目可能落入项目人类桶（2B 修复前不得视为最终注入形态）。

## §9 后续动作

1. 2A：v32 session 表、session/tier_guard/reclassify、supply 合并；验收 `cargo test --lib -- db:: ast::`。
2. 2B：AG 工具接入 `resolve_memory_tier` / `reclassify_memory` / session 桶标签与预算；前端轻回执。
3. 如未来开放主动提议/语义检索/账号级隔离，另立需求、评测与状态机。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版（AST G2）：两项人类决策落规则——workspace 级隔离（BR-AST-DATA-001）、自动写入+类型分级（BR-AST-STATE-001，保持可见/可溯源/可撤销三要素）；v1 记忆类型基线（preference/style/project_fact/session_context）；注入供给契约（BR-AST-DATA-002，MemoryInjection 结构延实现前登记 SYS）；注册链路 AST-MEMORY、术语 MemoryEntry；REQ_MAP（REQ-AST-001~004） |
| 2026-07-04 | v1.1 | 上游约束文件名指针更新（A-AG-*/A-DE-* 文件更名为 代理*/DiffEdit*，2026-07-04 人类确认；文档编号不变，无语义变更） |
| 2026-08-14 | v1.2 | AG-1.0-D3-AG-REF-AST-RUNTIME-CONTRACT-01：注册 TERM-AST-002 MemorySelectionRef；新增 §4.1 显式记忆选择契约与 1.0 不自动写入边界（R5-C / BR-SYS-DATA-007）——仅显式选择进入当前回合、不自动写入/提议/检索/注入、不自动转存；登记 BR-AST-STATE-001/BR-AST-DATA-002 自动能力在 1.0 关闭的漂移债务；补 REQ-AST-001 REQ_MAP。 |
| 2026-08-14 | v1.3 | AG-1.0-IMP-MEMORY-SELECTION-01：§4.1 供给端落地——AST 新增 list_manageable（workspace 作用域、active 条目含 content）经 ast.list_entries 路由暴露；前端记忆库面板（MemoryPanel，浏览/显式选择）构造 MemorySelectionRef 快照经引用注入总线进 Composer 输入区；data-only 不写回 AST、跨会话不串；自动写入/自动供给保持关闭（memory_link/supply 未接线）；BR-SYS-DATA-007 记忆半进入代码 @GOV 引用与测试 covers，audit 维持全绿。 |
| 2026-12-08 | v1.4 | AST-MEM-UI-01 + AST-MEM-USER-01：按人类 M1/M2/M3 回写——新增 TERM-AST-003 UserMemoryEntry；MemoryEntry 增 enabled（供给过滤，非生命周期）；类型统一为 preference/style/fact，session_context 暂停新增；BR-AST-DATA-002 扩展 active+enabled 与 100/150 tok；新增 BR-AST-DATA-003 用户级隔离（仅 preference/style、无 workspace_id）与 BR-AST-DATA-004 记忆卫生（去重/上限）；§4.1 改为“自动注入 + 显式引用 + 显式请求直写”边界；§7/§8 同步；REQ_MAP 补 REQ-AST-005。 |
| 2026-12-08 | v1.5 | AST-MEM-AUTO-01：Migration v30 新增 `source_tier` 权威分层（L2 `manual/explicit/confirmed` > L3 `auto`）；工作区新增 `lesson` 类型；`auto` 写入严禁跨进用户级且受 `revoked` 归一化指纹抑制；新增 `ast.confirm_entry` 与 `ast.search_memory`；`supply` / `memory_assembly` 实施 L2/L3 分块注入（100/150/100 ≤350 tok）。 |
| 2026-12-09 | v1.6 | AST-AG-MEM-TIER3-01 2A：新增 TERM-AST-004 SessionMemoryEntry / TERM-AST-005 MemoryTier；新增 BR-AST-DATA-005（会话级隔离/Fork/Purge/50 上限）、BR-AST-DATA-006（确定性四级守卫）、BR-AST-STATE-002（跨层迁移单事务）；类型表补 lesson 与 session 作用域；supply 顺序 user→workspace→session；§7/§8/§9 同步；REQ_MAP 补 REQ-AST-006。 |
