# Issue Trace: AG-MEM-TIER3-2B

- **Task ID**: `AG-MEM-TIER3-2B`
- **Owner**: AG（三层记忆工具契约）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类派单阶段 2B；批准方案 B（session_id 由 handler 按 turn_id 反查，不改 action_engine 管线），并批准 append `lib.rs` / `ast/routes.rs`。
- **状态**: 执行中，`confirmation: YES`。

## 1. 交付

1. `ast.save_preference`：scope 枚举 `["session","workspace","user"]`、default `session`、必填 `scopeReason`（1..120）；summary 内嵌三问判定树；handler 调 `tier_guard::resolve_memory_tier`，session 层经 `resolve_turn_session_id`（turn_id→agent_turns 反查）调用 `capture_session_memory`；查不到返回 `AST_SESSION_ID_UNAVAILABLE`，绝不静默回退 workspace；回执含 entryId/requestedScope/effectiveScope/downgraded/downgradeReason/sourceTier/deduped/suppressed。
2. `ast.revoke_memory` 支持 `smem_`；`ast.list_entries`/`ast.search_memory` 合并当前 session 条目（scope=session）。
3. 新增常规 dispatch 命令 `ast.reclassify_memory`（`ast/routes.rs` + `lib.rs` 注册/路由；无新增直调 command，白名单守卫不受影响）。
4. 会话级联：`ag::history::delete_session` 事务内 `session::purge_session`；`route_fork_session` 调 `clone_active_for_fork`，新建会话零泄漏。
5. 四桶预算：user 90 / project 120 / session 80 / auto 60，总 AST 350 不变；新增 `### 2.5 当前会话临时约定` 分段与 `[本会话 / kind]` 标签。
6. 前端：ToolCallCard 对 `ast.save_preference` 成功回执渲染单行轻提示与一键改层/撤销（`downgraded` 悬停展示原因）；`astService` 新增 `reclassifyMemory`、`revokeMemoryEntry(sessionId)`，`MemoryScope` 增加 session。

## 2. 验证（实跑）

| 命令 | 结果 |
|---|---|
| `cargo test --lib -- ag:: ast::` | **575 passed / 0 failed**（含新增会话隔离单测） |
| `cargo test --test sm_broadcast` | **7 passed / 0 failed**（L1 工具预算未超标） |
| `npx vitest run AgentUI.test.tsx agRuntime.test.ts` | **229 passed** |
| `npx tsc --noEmit` | **0 error** |
| `npm run test:governance` | **51 passed，findings: []** |

## 3. 未决

- `governance:audit` 仍红：`RB-AG-AG-TURN-017` 与 `API-AG-AG-TURN-003` 为并行组（AgentSessionContext/reference_runtime、agService/turn_control）产生的重复块 ID，不属本单文件；本单自身块 ID 冲突（EFFECT-AST-AST-MEMORY-964）已修复为 967。
- 未新增 save_preference 的 Rust 行为单测（验收命令未要求；业务语义由 tier_guard 2A 单测覆盖），如需可另补。
