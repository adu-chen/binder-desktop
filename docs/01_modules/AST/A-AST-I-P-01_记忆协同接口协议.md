---
文档编号：AST-I-P-01
文档状态：A
负责模块：AST
文档职责：AST 记忆协同模块级接口协议——记忆管理 command（浏览/编辑/删除/撤销）、自动写入回注、记忆供给接口
上游约束：A-SYS-I-P-02_IPC协议.md（骨架）、A-AST-M-T-01_记忆协同技术设计.md（BR-AST-* 规则、AST-MEMORY、MemoryEntry）、A-AST-M-S-01（SM-AST-01 记忆写入机）、A-WS-I-P-01（memory_entries 控制态）、A-SYS-I-P-01（MemoryInjection）、A-AG-I-P-01（供给消费）、ADU.md
直接承接：实现期 AST command 注册；写入由 AG 回合触发（自动）；供给消费经 AG；持久化经 workspace.db memory_entries
使用边界：声明语义级签名；组装裁剪归 AG（不重复）；不新增注册项；workspace 级隔离（决策）、自动写入按类型分级（决策）
变更要求：写入策略接口变更涉产品决策须人类授权；供给结构回写 A-SYS-I-P-01（MemoryInjection）
治理成熟度：draft
---

# Binder 记忆协同接口协议（AST · L2 接口层）

## §1 文档定位

```
A-SYS-I-P-02（骨架）→ 本文（AST 管理/写入/供给接口）→ 实现 + @GOV(追溯 A-AST-M-T-01)
写入：AG 回合 → ast.capture（自动，SM-AST-01）；供给 → AG 消费；持久化 → memory_entries（workspace 级隔离）
```

## §2 接口清单（AST-MEMORY / SM-AST-01）

### 2.1 IPC command（管理面）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `ast.list_entries` | 无（当前实现返回项目级 + 用户级，含 active/revoked；面板前端过滤） | 条目列表（entryId / scope / enabled / status / kind / content / originTurn / createdAt） | — | BR-AST-DATA-001/003（隔离） |
| `ast.create_entry` | scope（workspace/user）、kind、content、originTurn 可空 | entryId、scope、deduped | 无类型/无来源/kind 非法/重复/超限 → 拒绝 | SM-AST-01 Writing；BR-AST-DATA-004 |
| `ast.update_entry` | entryId、content | 更新确认 | 不存在/非 active/重复 → 拒绝 | 用户可管理 |
| `ast.set_entry_enabled` | entryId、enabled | 更新确认 | 不存在/非 active → 拒绝 | BR-AST-DATA-002（供给过滤） |
| `ast.revoke_entry` | entryId | Revoked（不可复活，即刻停止供给） | 不存在/已撤销 → 幂等不报错 | SM-AST-01 revoke |

### 2.2 Agent 工具（AG-ACTION-ENGINE）

| 工具 | 语义 | 约束 |
|---|---|---|
| `ast.list_entries` | 只读列出当前 workspace 可管理条目，返回 entryId/scope/enabled/status | S0；不自动写入 |
| `ast.save_preference` | 用户明确要求“记住”时写入；scope 默认 workspace，可选 user | S1 直写；user 仅 preference/style；不做静默抽取 |
| `ast.revoke_memory` | 按 entryId 撤销；按 `umem_` 前缀路由用户级，否则限当前 workspace | S1；撤销不可复活 |

### 2.3 内部供给

`ast.supply` 不作为 IPC 暴露；由 `src-tauri/src/ast/supply.rs::supply_with_trace` 在 AG 回合装配时调用，
返回用户级在前、项目级在后的 `MemoryInjection`；预算拆分（100/150，总 250 tok）归 AG `memory_assembly`。

## §3 测试与验收

- create/update/enable/revoke 限当前 workspace（用户级无 workspace_id）；跨 workspace 不可见。
- kind 白名单：workspace = preference/style/fact；user = preference/style；`session_context` 新写拒绝。
- 去重（同 scope+kind+content）、项目 200 / 用户级 100 上限。
- 撤销/删除为终态，不可复活；已删除可查看不可恢复。
- supply 仅 active+enabled；用户级 100 + 项目级 150 ≤250；空集不注入；`entryId`/`scope`/`enabled` 可溯源。
- 与 AG 的 `ast.save_preference` / `ast.revoke_memory` 端到端闭环。

## §4 债务

- 语义相关性检索、FTS/向量不做；`session_context` 无自动失效，暂停新增。
- 用户画像/账号级隔离不做；用户级为本机全局。
- `lib.rs` 5 条路由注册在 EMB-SCREEN-CAPTURE-01 提交后补；补后跑 `ipc::system_tests`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-12 | v1.0 | 初版（实现前置件）：AST 接口协议——capture 自动写入（无类型无来源拒绝）/list/edit/revoke（不可复活）/delete/supply（active+分级，空集不注入）；workspace 级隔离断言；零新增注册项；债务（筛选机制/失效触发/@mention 纳入延后） |
| 2026-12-08 | v1.1 | AST-MEM-UI-01 + AST-MEM-USER-01：按实际实现重写接口清单——IPC 为 `ast.list_entries` / `create_entry` / `update_entry` / `set_entry_enabled` / `revoke_entry`；Agent 工具为 `ast.list_entries` / `save_preference`（scope）/ `revoke_memory`；补充用户级只读/写入约束、100/150 tok 预算、去重与上限、lib.rs 待补路由债务。 |
