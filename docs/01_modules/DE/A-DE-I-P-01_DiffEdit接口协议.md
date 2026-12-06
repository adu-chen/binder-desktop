---
文档编号：DE-I-P-01
文档状态：A
负责模块：DE
文档职责：DE Diff Edit 模块级接口协议（L2 接口层）——按 A-SYS-I-P-02 骨架声明 diff 生成接口（承接 AG ChangeProposal）、裁决/自动应用接口（accept/reject/expire）、过期与冲突重检接口、审阅呈现对接；产品核心交互「代理回合→diff→LogicalState/落盘」的 DE 侧 command 面
上游约束：A-SYS-I-P-02_IPC协议.md（骨架）、A-DE-M-T-01_DiffEdit技术设计.md（BR-DE-* 规则、DE-DIFF、payload 形状、TERM-DE-001/002/005）、A-DE-M-S-01_DiffEdit状态机设计.md（SM-DE-01）、A-WS-I-P-01_工作台接口协议.md（persist_diff_batch/apply_diff/discard_diff 复用）、A-ED-I-P-01_编辑器接口协议.md（locate_block/装饰层呈现）、A-SYS-I-P-01_数据结构定义.md（ProposalBatch/PendingDiff、payload 字段）、ADU.md
直接承接：实现期 DE command 注册；Agent 1.0 由 SM-AG-02 `propose_edit` 经 `de.generate_diff` 提交 ChangeProposal；前端审阅 UI 经裁决接口；落盘经 WS（apply_diff）、呈现经 ED（装饰层）；CBT 仅为未来 Profile 潜在调用方
使用边界：本文声明 DE 接口语义级签名；持久化与落盘经 WS（A-WS-I-P-01，不重复）、呈现经 ED（A-ED-I-P-01，不重复）；不新增 RULE/CHAIN/CONSTRAINT/TERM；裁决 UI 形态（DE-04）属实现期，本文只定接口
变更要求：裁决接口语义变更须复核 SM-DE-01 与 SM-WS-02 双侧；payload 形状变更回写 A-SYS-I-P-01；ChangeProposal 接口变更复核 AG 当前调用方，未来 CBT Profile 启用时另行复核
治理成熟度：draft
---

# Binder Diff Edit 接口协议（DE · L2 接口层）

## §1 文档定位

```
A-SYS-I-P-02（骨架）→ 本文（DE 生成/裁决/过期接口）→ 实现 + @GOV(追溯 A-DE-M-T-01)
上游：SM-AG-02 propose_edit(ChangeProposal) → de.generate_diff；下游：已有或 pending 后打开的文档 → ED LogicalState，持续未打开文档 accept → ws.apply_diff、呈现 → ed.mount_decoration
```

DE 是「代理回合→diff→LogicalState/落盘」链的中枢：接 Agent 1.0 `propose_edit` 的 ChangeProposal 生成 PendingDiff，经 ED
装饰层或 DiffCard 呈现审阅；已有 LogicalState 的目标立即受控预览并等待保存，持续未打开的目标只由卡片
临时挂载、accepted 后驱动 WS 落盘。后台 pending 在用户打开文档时必须迁移到前一条路径，rejected/expired
不写文件。

## §2 diff 生成接口（DE-DIFF / SM-DE-01 / BR-DE-DATA-001）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `de.generate_diff` | ChangeProposal（原子操作可带 `adjudication_group`；target_blocks: DocRef+blockId、修改内容、origin: 模块/回合/tool_call、DiffProjection 基线元数据；CreateDocumentBundle 初始内容必须附 operation_id/origin=create_document_bundle） | ProposalBatch + `diffs[]`（一个或多个独立 SM-DE-01 Pending，含 group_index/group_count）+ 呈现就绪 | **anchor_lost / invalid_group**；已打开文档缺 session 基线；CreateDocumentBundle 目标 DiskState/operation 不存在或不匹配；任一组校验或持久化失败则整批零生成 | 经 `ed.locate_block`/AgentReadContext 全组校验 + 单事务原子持久化 `DiffPayload` 与 `pending_diffs`；同文档同批结构化 projections 聚合为一次 ED 预览，随后逐卡 mount/呈现 |
| `de.get_diff` | diff_id | PendingDiff + DiffPayload（含 before_snapshot 对比基准） | 不存在 | BR-DE-DATA-002（重启恢复可重建审阅） |
| `de.list_diffs` | `diffIds` 或 `status`（可空 → workspace 全量） | PendingDiff 详情列表（按 `diffIds` 与按 `status` 均统一返回完整 `projection`、`terminal_reason` 与 `superseded_by_diff_id`；`html_canvas` 整篇替换优先返回完整源码真值） | — | 多 diff 并存呈现与重启/切页恢复（BR-DE-DATA-002 / BR-DE-DATA-003） |
| `de.update_image_diff_snapshots` | diff_id、before/after ImageSnapshot、affectedBlockIds | 将 ED 实际应用结果补入既有 ImageOperation DiffPayload；首次写入后只接受同值幂等重试 | workspace/diff 不匹配、非 image_ops、快照字段/路径/hash 无效、已写值冲突 | BR-DE-DATA-002；只补审阅载荷，不修改文档内容或 diff 终态 |

`patch_kind=block_ops` 时 DiffProjection 必须携带版本化 StructuredBlockEditPayload。每个目标块的
beforeNode/afterNode、blockId、expectedNodeType 与 fingerprint 是执行、详细审阅和精确拒绝的共同
真值；before/after 文本摘要只供紧凑卡显示，不得反向重建执行载荷。该 kind 仅允许
`draft_mode=current_editor`，不得进入 open_session HTML 字符串或 background raw apply。

分组协议固定为：同一现有 blockId 的多个操作先在共同基线内合成为一个块候选；不同文档或不连续目标
必拆；默认每个块候选独立；只有相同 `adjudication_group`、目标区间相邻/重叠且同一事务可校验时合并；
整篇 replace_document 单独一组。
服务端忽略任何试图跨非连续块合并的声明并返回 invalid_group，不得降级为整篇单卡。所有组先校验再原子
写入，结果中每个 DiffProjection 必须含 `proposal_batch_id/group_index/group_count`。
同一文档同批结构化 projections 必须携相同 `base_session_version/base_content_hash`，目标集合互不重叠且
反向操作彼此独立；前端只有收齐并核对 `group_count` 后，才可聚合 operations 做一次前向 ED 事务。事务
成功后逐卡保持 pending；事务失败则该文档 cohort 全部失效且 LogicalState 不得残留部分修改。
当前可拆多卡的 patch_kind 仅为活动 `current_editor` 的 `block_ops`，以及具稳定 blockId/逐块 before/after
的 `replace_block`；`replace_document/style_ops/table_ops/image_ops` 和 `open_session` 字符串应用保持单卡。

`patch_kind=table_ops` 时 DiffProjection 必须携带受限 TableOperation 及 before/after TableSnapshot，
包括每个逻辑单元格的 `backgroundColor`。DiffCard 直接消费该投影：`set_cell_background` 按 `RnCn`
呈现修改前后色块与 `#RRGGBB`，`null` 明确呈现为无底纹；不得从原始 HTML 或工具请求参数猜测差异。

`patch_kind=image_ops` 时初始 DiffProjection 必须携带受限 ImageOperation、生成基线与项目来源/锚；
持久载荷 envelope 固定 `payloadVersion=1`，该版本允许快照字段在 ED 应用前缺省、应用后完整固化。
ED 在当前 LogicalState 单事务应用后立即调用 `de.update_image_diff_snapshots` 固化真实 before/after
ImageSnapshot 与受影响 Block。后续 `de.list_diffs(diffIds)` 必须从持久载荷返回
`image_before/image_after/image_affected_block_ids`，DiffCard 直接消费该投影细分插入与删除；该 kind 仅允许
`draft_mode=current_editor`，不得进入后台 raw apply 或非活动会话字符串替换。同一图片单批可各含一次
resize/layout/move 并按固定顺序执行，delete 独占；DiffCard 必须逐项呈现插入、删除、缩放、移动与
对齐的真实前后快照，不得只细分插入/删除。

`patch_kind=ude_batch` 时 `DiffProjection` 必须携带 `ude_batch` 操作序列、受影响块/域清单及可读语义摘要；
纯样式或页眉页脚/页面设置等非正文域变更必须由 `DiffCore` / DE 生成结构化样式标签与逐项明细，严禁以相同前后纯文本掩盖样式变更，
亦严禁在摘要中透出原始 ProseMirror JSON。`host_kind=html_canvas` 的 `replace_document` 必须在 `diff_payloads` 持久化完整修改前后源码，
`_projection` 摘要仅承担展示用途。

## §3 裁决接口（DE-DIFF / SM-DE-01 / BR-DE-STATE-001）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `de.accept_draft_diff` | `diffId`、`applyContext`（`current_editor`/`open_session`/`headless_session`）、基线与当前 `LogicalState` 版本/哈希 | Accepted（不可逆）；服务端用已持久化 DiffPayload 校验本卡目标与基线，仅确认已进入 `LogicalState`，不触发 `ws.apply_diff`；成功后 ED 立即复位该卡 `GreenReview`，不等待保存；切离标签页后接受已应用草稿同样补传非活动会话基线 | 本卡目标或基线不匹配 → 拒绝并只使本卡失效；终态后再调用 → 协议错误 | SM-DE-01 Accepted → ED/WS save 路径 |
| `de.accept_diff` | `diffId`、可选 `retry`（`ApplyError` 重试标记） | Accepted（不可逆）→ 仅当目标持续没有 `LogicalState` 时触发 `apply_diff_sm`（首次走 `AwaitingDecision→Applying`，重试走 `ApplyError+Retry→Applying`），原子落盘成功后再登记 `mark_bdocx` | 目标已打开或已迁移 → `DE_OPEN_DOC_REQUIRES_LOGICAL_STATE`；磁盘基线偏离 → `WS_SAVE_CONFLICT`（投影为冲突不可重试）；可重试 I/O/DB 失败 → `SM-WS-02 ApplyError` 留待重试 | SM-DE-01 Accepted → SM-WS-02（X-INTER-001，未打开文档后台落盘触发） |
| `de.reject_diff` | `diffId` | Rejected（不可逆）→ 有 `LogicalState` 时遵循两阶段原子拒绝：先在前端完成受控回滚（含非激活纯文本行匹配校验与整篇叠加 LIFO 守卫），失败即中止不触达后端；后端返回 `expired` 或异常时前端补偿恢复正文，成功后立即复位装饰 | 本卡目标已变化或乱序 → conflict/`ED_OPEN_SESSION_AFTER_MISMATCH`/`ED_DRAFT_ROLLBACK_OUT_OF_ORDER`，不得影响同批其他卡；终态后再调用 → 协议错误 | 不写文件 |
| `de.promote_pending_diff_on_open` | `diffId`（ED 已用同一 DiffPayload 建立 LogicalState 并应用绿色预览后调用） | 保持 Pending；校验卡片仍可迁移，并使其退出后台路径 | 已 accepted/rejected/expired → 协议错误 | BR-CORE-STATE-003，ED-EDIT |
| `de.expire_diff` | `diffId`、`reason`、可选 `supersededByDiffId`、`turnId`/`traceId`/`sessionId` | Expired（不可逆）→ `ws.discard_diff` 写入 `terminal_reason`（传入 `supersededByDiffId` 时固化为 `"superseded_by_diff:<id>"` 并按请求参数→本卡 DB→后继新卡 DB 顺序回填 `traceId`/`sessionId` 记录 `de.superseded` 事件）+ 装饰复位 | 终态后再调用 → 协议错误 | 重叠全覆盖取代、自动应用失败、超时或外部变更关闭 |

> 终态互斥不可逆：accept/reject/expire 后再裁决 → 协议错误（终态不可转移，BR-DE-STATE-001）。
> GreenReview 生命周期：只覆盖未裁决卡；accepted/rejected/expired 成立即复位，保存不承担装饰复位；
> 已裁决卡在非当前标签、未打开文档或重载后不得补挂。
> 用户裁决交互经 ED 装饰层 `ed.on_decoration_action` 或 DiffCard 转达至此（ED 不代裁，X-FORBID-005）。
> `draft_mode=open_session` 或由 background 迁移成 `current_editor` 的卡片在 DiffProjection 到达后先执行 ED session 受控预览事务，
> 成功后仍保持 Pending 并保留用户裁决入口；用户可显式接受，也可保存仍有效的预览，二者均调用
> `de.accept_draft_diff`。预览失败或基准已推进时调用 `de.expire_diff` 或投错误卡；这些路径都不得调用
> `de.accept_diff` 触发后台落盘。
> 同一文档同批结构化多卡的整篇 session version/hash 在共享预览后必然推进；该推进不是逐卡失效依据。
> 接受、拒绝与保存必须按各卡目标 after fingerprint 判断；保存可逐卡接受所有仍有效预览，但不得把目标
> 已变化的卡或同批其他卡的既有终态改写。

工作区资源操作不得进入本协议：`delete_doc/delete_folder/create_doc/create_folder/rename/move/restore` 不是合法
patch_kind，也不得用空 `before/after` 或“删除文档”投影伪造成 ChangeProposal。它们只走 A-WS-I-P-01 的
WorkspaceOperation 接口。CreateDocumentBundle 是唯一例外，但 DE 只接收资源创建成功后的“初始内容”部分；
`de.reject_diff` 对该卡返回内容裁决请求，实际安全删除由 WS 按 operation_id 和三重基线执行。

## §4 过期与冲突重检接口（DE-DIFF / BR-DE-STATE-002 / BR-DE-DATA-003）

| command/事件 | 参数（语义） | 结果 | 归属 |
|---|---|---|---|
| `de.check_expiry` | 可选 `relPath` / `timeoutMs`（事件驱动：文档重载、外部变更或落盘后按需触发，无轮询定时器） | `{ checked, expiredDiffIds, reasons }`；对过期纯后台卡落终态并广播 `SM-DE-01 Expired` + `SM-WS-02 Discarded` | 磁盘哈希偏离或超时→Expired；检测不可得或已有 LogicalState 活跃草稿→保守维持 Pending（BR-DE-STATE-002） |
| `de.recheck_overlap` | ProposalBatch 预览完成、落盘事件或 ED session 自动应用事件触发 | 重叠 pending diff 三态重检结果：`full_superseded` 转 `Expired(superseded_by_diff)`，`partial` 保留 `Pending` 并标注 `supersededTargetKeys`/`residualTargetKeys`/`partialOverlapByDiffIds` 记 `diff.partial_overlap_retained`，`disjoint` 保持独立 | BR-DE-DATA-003；当前 batch_id 的兄弟卡排除，按目标集合而非整篇 hash 判断 |

## §5 跨模块对接小结（不重复定义，仅索引）

| 环节 | 调用 | 文档 |
|---|---|---|
| 接 AG 产出 | SM-AG-02 ToolExecuting(propose_edit) → `de.generate_diff`；返回 ToolResult + DiffProposed/结构化失败 | A-AG-M-S-01 §3 |
| 锚校验/呈现/自动应用 | `ed.locate_block` / `ed.apply_session_diff` / `ed.mount_decoration` / `ed.dismiss_decoration` | A-ED-I-P-01 §3/§4 |
| 未打开文档落盘/丢弃 | `ws.apply_diff` / `ws.discard_diff` | A-WS-I-P-01 §4；仅 BR-CORE-STATE-002 分支 |
| 外部变更 | 订阅 `ws.external_change` → check_expiry | A-WS-I-P-01 §6 |

## §6 测试与验收

- `de.generate_diff` 对同块多操作/单块/相邻不可分/相邻可独立/不连续/跨文档样本产生符合分组规则的 1/N 个 Pending；
  同批 group_index 稳定，任一组锚或事务无效→整批 GenFailed 且零残留；同文档同批结构化多卡共享
  基线、收齐后一次 ED 预览，任一卡接受/拒绝不改变其他卡，拒绝只反向自身目标；`de.accept_diff` 只对持续无
  LogicalState 的文档触发 `ws.apply_diff`、ApplyError 不回退终态；`de.accept_draft_diff` 不触发
  `ws.apply_diff`；保存仍有效 pending 预览时必须裁决为 accepted/awaiting_save，基准已推进时必须先失效；
  `de.promote_pending_diff_on_open` 后不得再调用后台 accept；
  reject/expire 不写文件 + 装饰复位；终态后再裁决被拒；
  过期保守性（检测不可得不误杀）；重叠重检（先序落盘后陈旧者 Expired）；同批卡可独立终态；全链与 AG/ED/WS G5 联调。

## §7 债务与盲区

- 批量 UI 不新增 `de.accept_batch`/`de.reject_batch` 状态语义；实现可并行/串行调用既有逐卡命令，
  必须逐项返回结果且保留部分裁决的真实状态。未来 CBT Profile 不从本文推导新的批次协议。
- ~~payload 序列化与 before_snapshot 存储形态延实现期~~ → **已解除（PI-BE-02，2026-06-23）**：
  DiffPayload（TERM-DE-004）持久化于 workspace.db `diff_payloads` 表（payload_ref 主键，after_content
  BLOB、before_snapshot TEXT、is_new_doc），经 PendingDiff.payload_ref 关联；`de.accept_diff` 经此取回
  after_content 在无 LogicalState 的 accepted 分支触发 `ws.apply_diff` 落盘；已有或迁移后的
  LogicalState 分支只经 ED 预览与 save 落盘。DE 拥有载荷形状、WS db 承载持久化（A-DE-M-T-01 §1）。
- ~~`de.check_expiry` 的触发驱动（定时 vs 呈现时 vs 裁决时）延实现期~~ → **已拍板闭合（D4，2026-12-06）**：确立为事件驱动（`de.check_expiry` 正式注册、后台落盘后同路径自动校验、`de.list_diffs(status=pending)` 读取时保守校验），不启用后台轮询定时器。
- 已打开或迁移后的预览卡必须支持现有 `de.reject_diff` 的精确回滚；跨会话长期撤销、文档级回滚等额外
  能力仍需后续设计 `de.undo_applied_diff` 或时间轴协议，本轮不得以禁用裁决替代回滚。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-09-03 | v1.11 | AG-ADAPTIVE-RUNTIME-DESIGN-01：de.generate_diff 改为全组校验后返回 ProposalBatch + diffs[]；锁定 adjudication_group 的受控合并、非连续/可独立块拆卡、批次原子生成；同文档同批结构化卡共享基线并一次预览，随后按目标 fingerprint 逐卡独立裁决。 |
| 2026-06-12 | v1.0 | 初版（实现前置件，核心交互链 DE 侧）：DE 接口协议——生成 3 条（generate_diff 接 ChangeProposal+锚校验、get/list）、裁决 2 条（accept 唯一触发落盘不可逆、reject）、过期与重检 2 条（check_expiry 保守过期 / recheck_overlap 冲突）；§5 跨模块对接索引（AG/ED/WS，不重复定义）；零新增注册项；债务（批量裁决接口待 DE-04 决策、序列化/过期触发延实现期） |
| 2026-07-04 | v1.1 | 术语统一清扫（承 2026-07-04 人类三轮裁决）：正文禁用别名替换——内联辅助→局部修改、自动补全→辅助续写、对话编辑→Diff Edit、Chat↔Build 接管→构建移交/回落、chat/chat-agent 回合→代理回合；文件名与变更记录历史行不改写 |
| 2026-07-18 | v1.2 | 补齐已打开文档接口边界：`de.accept_draft_diff` 确认 current/open session LogicalState，不触发后台落盘；`de.accept_diff` 限未打开文档；新增 `de.expire_diff` 承接 open_session 自动应用失败 |
| 2026-07-27 | v1.3 | DE-SAVE-IMPLICIT-ACCEPT-01：确定任意保存动作是已应用草稿 Diff 的接受入口；保存编排先调用既有 `de.accept_draft_diff`，再走 ED/WS 保存链，以既有 effect_status 回调确认 saved。 |
| 2026-07-28 | v1.4 | BDocx TableCellShading：`patch_kind=table_ops` 的 DiffProjection 明确携前后 TableSnapshot；DiffCard 按逻辑坐标显示前后色块、色值与无底纹状态。 |
| 2026-07-29 | v1.5 | BDOCX-IMAGE-AGENT-EDIT-01：新增 patch_kind=image_ops 的 ImageOperation、项目来源/锚、current_editor 与 structured DiffCard 契约；补充 `de.update_image_diff_snapshots` 一次性幂等持久化以及历史查询返回前后 ImageSnapshot 的闭环。 |
| 2026-07-30 | v1.6 | 图片代理编辑闭合审计：image_ops 接口同步同图 resize/layout/move 组合、delete 独占，并明确五类图片操作均须由真实前后快照结构化呈现。 |
| 2026-07-30 | v1.7 | AG-RICH-BLOCK-STRUCTURED-EDIT-01：新增 patch_kind=block_ops 的 exact node before/after、活动草稿限定与逐块结构化审阅；文本摘要不再承担执行或回滚。 |
| 2026-08-13 | v1.11 | DIFF-STATE-COMPASS-01：`de.accept_draft_diff` 固定为显式卡片接受，`de.accept_diff` 固定为持续无 LogicalState 的原子落盘；`open_session/migrated_open` 预览后保持 pending 并支持接受/拒绝，不再自动 accepted 或禁用裁决。 |
| 2026-08-13 | v1.12 | 人类复核：保存有效 pending 预览同样调用 `de.accept_draft_diff`，先写 accepted/awaiting_save 再交给保存链；基线推进时调用方改走 `de.expire_diff`，不得接受旧卡。 |
| 2026-08-21 | v1.13 | 工作区资源操作基线重构：de.generate_diff 对 CreateDocumentBundle 初始内容增加 operation_id/origin 校验；资源创建/删除/重命名/移动/恢复禁止作为 patch_kind 或空投影 DiffCard；安全拒绝删除由 WS 三重基线补偿。 |
| 2026-11-24 | v1.14 | GREEN-REVIEW-LIFECYCLE-01：`de.accept_draft_diff` 成功后 ED 立即复位该卡 GreenReview，不等待保存；`de.reject_diff` 明确立即复位装饰；补 GreenReview 只覆盖未裁决卡的接口注记。 |
| 2026-12-06 | v1.15 | Diff 全栈修复接口同步（W0–W4）：`de.generate_diff` 单事务原子化、`de.list_diffs` 全查询投影与 `superseded_by_diff_id`/`html_canvas` 真值、`ude_batch` 语义摘要、`de.accept_draft_diff` 补 `headless_session` 与切页基线、`de.accept_diff` 补 `retry` 与 `mark_bdocx` 落盘后置、`de.reject_diff` 两阶段原子拒绝、`de.expire_diff` 补 `supersededByDiffId`。 |
| 2026-12-06 | v1.16 | D2/D3/D4 接口收口：正式注册 `de.check_expiry` 事件驱动过期接口；`de.list_diffs` 联查现代 `pptx_review_ops` 与持久化 BXlsx `pending_diffs`；`ed.xlsx_save_session` 落实保存即接受有效 pending 并翻转 `awaiting_save→saved`。 |
| 2026-12-06 | v1.17 | DE-WAVE2-FIX-01（人类裁决升格 F1/F6）：`de.recheck_overlap` 同步三态重叠分级与 `partial` 残余保留；`de.expire_diff` 补 `turnId`/`traceId`/`sessionId` 透传与 `supersededByDiffId` 回查契约。 |
