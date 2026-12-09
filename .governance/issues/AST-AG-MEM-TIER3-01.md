---
文档编号：AST-AG-MEM-TIER3-01
文档状态：A
负责模块：AST（SYS 协助 db v32）
文档职责：三层记忆架构 2A——会话级记忆持久化、确定性分级守卫、跨层迁移事务与供给合并
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、AGENTS.md、A-AST-M-D-01、A-AST-M-T-01、A-AST-M-S-01、A-AST-I-P-01、A-SYS-I-P-01
直接承接：src-tauri/src/db/mod.rs、src-tauri/src/ast/{mod,session,tier_guard,reclassify,supply}.rs
使用边界：只做 2A 存储/守卫层；不改 AG 工具、AG 注入预算、前端回执（2B）；不新增 IPC command
变更要求：完成后保留文档状态 A；不执行 git commit
---

# Issue Trace — AST-AG-MEM-TIER3-01（2A：三层记忆存储与确定性分级）

## 1. 用户可见症状

1. 会话里说过的临时约定（如“测试代号 adutest009”“本次测试先这样”）会因缺少会话级容器而被误写进项目级长期记忆，后续会话继续生效，造成串话。
2. Fork 会话无法继承父会话的临时约定；删除会话后临时记忆没有级联清理。
3. 记忆写入层级完全依赖 Agent 自行判断，缺少零 LLM 成本的确定性守卫；用户级仍可能被 auto 写入污染。

## 2. 入口点

- DB：`src-tauri/src/db/mod.rs::MIGRATIONS` 追加 v32（`session_memory_entries`）。
- 新模块：`src-tauri/src/ast/session.rs`（会话级 CRUD/Fork/Purge）、`tier_guard.rs`（纯函数分级）、`reclassify.rs`（单事务跨层迁移）。
- 供给：`src-tauri/src/ast/supply.rs::supply_with_trace` 在 `session_id` 存在时并入 session 桶。

## 3. 相关规则

- `BR-AST-DATA-001`（workspace 隔离）、`BR-AST-DATA-002`（active+enabled 供给、顺序与预算）、`BR-AST-DATA-003`（用户级仅 preference/style）、`BR-AST-DATA-004`（去重/上限）
- 新增 `BR-AST-DATA-005`（会话级记忆隔离/生命周期/Fork/Purge/50 上限）
- 新增 `BR-AST-DATA-006`（确定性分级守卫 4 条硬规则）
- 新增 `BR-AST-STATE-002`（跨层迁移单事务：旧条目 revoke + 目标层新条目）
- `BR-AST-STATE-001`（撤销终态不可复活）、`BR-SYS-PERSIST-001`（v32 迁移）
- `X-SHARED-001`（`MemoryInjection` 跨模块结构）

## 4. 相关链路

`AST-MEMORY`（会话/项目/用户三层供给）；`DATA-MIGRATE`（v32）；2B 将接 `AG-TURN`/`AG-TOOL`/`REF-INJECT`。

## 5. 生产者块

- `src-tauri/src/ast/session.rs`：`capture_session_memory` / `list_active` / `revoke_memory` / `clone_active_for_fork` / `purge_session`
- `src-tauri/src/ast/tier_guard.rs`：`resolve_memory_tier`
- `src-tauri/src/ast/reclassify.rs`：`reclassify_memory`
- `src-tauri/src/ast/supply.rs::supply_with_trace`（session 桶合并）
- `src-tauri/src/db/mod.rs` v32 迁移

## 6. 消费者块

- 2B 的 AG 工具与注入层（本阶段不改，待 2B 接入）
- `src-tauri/src/ag/memory_assembly.rs` 现有调用方（2A 仅保证 `supply` 返回 session 条目；2B 再调标签/预算）

## 7. 路径上的空规则块

无新增 `rules: []` 块；新模块全部带 `@GOV`。

## 8. boundary 假设

- `session_memory_entries` 以 `(workspace_id, session_id)` 双键隔离；新会话不可见；Fork 生成新 `smem_` ID 并保留 `origin_turn`；删除会话按 session 级联清理。
- 用户级 auto 写入硬拒绝（`AST_AUTO_USER_FORBIDDEN`）；用户级非 preference/style 自动降级 workspace；临时/测试信号强制 session；非法 scope 保守 session。
- 跨层迁移单事务：旧条目先 revoke（终态），目标层写 `source_tier='confirmed'`（降级到 session 时 `explicit`）；workspace→session 降级后，原 workspace revoked 指纹由既有 `capture_memory_with_source` 的 auto 抑制逻辑拦截。
- `MemoryInjection.source_tier` 已由 v30 提供；session 条目沿用同一字段。

## 9. 运行时假设

- v32 在既有 `workspace.db` 上追加 `session_memory_entries` 与索引，不重建既有表；重复 migrate 幂等。
- `source_tier` 列已存在于 `memory_entries`/`user_memory_entries`（v30），v32 不再重复添加。
- `supply_with_trace` 的 `session_id` 为 `Some` 且非空时才查询 session；`None` 行为与 2A 前一致。
- 2A 不注册新 IPC；`ast.*` 管理面 command 已由 AST-MEM-UI-01 注册，本阶段不新增。

## 10. 疑似不变量破坏

- **会话串档**：session 查询必须带 `workspace_id + session_id`；新会话/他 workspace 不可见。
- **跨层迁移半写**：必须单事务；失败整体回滚，旧条目不 revoke、目标层不残留。
- **用户级污染**：auto+user 直接拒绝；user 仅 preference/style；降级后仍走临时信号复核。
- **撤销复活**：旧条目 revoke 后不可恢复；auto 写入命中 revoked 指纹静默抑制。
- **供给顺序**：user → workspace → session，各桶内部按 (authority_priority, kind_priority) 稳定排序。
- **迁移版本**：v32 只追加，不改 v1–v31。

## 11. 验证计划

- `cargo test --lib -- db::`（v32 表/索引/幂等）
- `cargo test --lib -- ast::`（session/tier_guard/reclassify/supply）
- `cargo check --lib`（0 warning）
- 文档回写后 `npm run governance:generate` + `npm run governance:audit`
- 2A 不跑前端/AG 门禁；2B 再跑。

## 文件范围控制

允许修改的文件见 `.governance/scopes/AST-AG-MEM-TIER3-01.json`。
本阶段禁止触碰 `src-tauri/src/ag/**`、`src/components/ag/**`、`src/services/agService.ts`；2B 再接。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-09 | v1.0 | 初版（2A）：v32 session 表、session/tier_guard/reclassify、supply 合并；锁定不改 AG/前端 |
