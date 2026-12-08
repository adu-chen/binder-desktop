---
文档编号：AST-MEM-UI-01
文档状态：A
负责模块：AST
文档职责：AST 记忆库项目级管理闭环（CRUD/启停/卫生约束）、entryId 断链修复、过时需求与接口文档回写
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、AGENTS.md、A-AST-M-D-01、A-AST-M-T-01、A-AST-M-S-01、A-AST-I-P-01、A-SYS-I-P-01
直接承接：src-tauri/src/ast/*、src-tauri/src/db/mod.rs、src-tauri/src/types/mod.rs、src-tauri/src/ag/action_providers/mod.rs、src/services/astService.ts、src/components/ws/MemoryPanel.tsx
使用边界：不新增实体/关系图谱、场景模板、后台抽取、向量检索、云同步；不改 AG 回合架构；不触碰 EMB 在飞文件
变更要求：完成后保留文档状态 A；不执行 git commit
---

# Issue Trace — AST-MEM-UI-01（项目记忆管理闭环 + entryId 断链修复）

## 1. 用户可见症状

1. 左侧栏「记忆库」只能浏览和“引用”，不能新建、编辑、停用或删除；用户无法直接管理自己的项目记忆。
2. Agent 调用 `ast.list_entries` 时拿不到 `entryId`，导致“忘掉某条记忆”在跨会话后不可用；`ast.revoke_memory` 实际断链。
3. 面板空态仍写“仅显式选择的条目会进入回合”，与当前每回合自动注入的实际行为不符。

## 2. 入口点

- 前端：`src/components/ws/MemoryPanel.tsx` 的 `listMemoryEntries()` 加载与“引用”按钮。
- IPC：`src-tauri/src/ast/routes.rs::route_ast_list_entries`（`ast.list_entries`）。
- Agent 工具：`src-tauri/src/ag/action_providers/mod.rs` 的 `ast.list_entries` / `ast.save_preference` / `ast.revoke_memory`。
- 供给：`src-tauri/src/ast/supply.rs::supply_with_trace`，由 `src-tauri/src/ag/memory_assembly.rs` 调用。

## 3. 相关规则

- `BR-AST-DATA-001`（workspace 隔离、纯本地、管理面可感知）
- `BR-AST-DATA-002`（active 供给、类型优先级、空集不注入；本次扩展 `enabled` 过滤）
- `BR-AST-STATE-001`（类型/来源可溯、撤销终态不可复活）
- `BR-AST-DATA-003`（新增：用户级写作偏好隔离与类型硬限制；本单只先登记，单 2 落代码）
- `BR-AST-DATA-004`（新增：记忆卫生——同 scope+kind+content 去重、active 上限）
- `BR-SYS-DATA-007`（显式记忆选择与 1.0 边界；本次按 M1/M2 回写为“默认自动注入 + 显式引用补充”）
- `BR-SYS-PERSIST-001`（迁移版本单调递增、保留既有数据）
- `X-SHARED-001`（跨模块供给结构经 SYS）

## 4. 相关链路

`AST-MEMORY` → `AG-TURN`（记忆装配）；`IPC-CALL`（管理面 command）；`DATA-MIGRATE`（v28）。

## 5. 生产者块

- `[BR-AST-DATA-001-QUERY-AST-AST-MEMORY-004]` `src-tauri/src/ast/store.rs::list_active`
- `[BR-AST-DATA-001-QUERY-AST-AST-MEMORY-002]` `src-tauri/src/ast/store.rs::list_for_management`
- `[BR-SYS-DATA-007-QUERY-AST-AST-MEMORY-003]` `src-tauri/src/ast/store.rs::list_manageable`
- `[BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-001/002]` `src-tauri/src/ast/capture.rs::capture_memory` / `revoke_memory`
- `[BR-AST-DATA-002-QUERY-AST-AST-MEMORY-001]` `src-tauri/src/ast/supply.rs::supply_with_trace`
- `[BR-SYS-DATA-007-API-AST-AST-MEMORY-001]` `src-tauri/src/ast/routes.rs::route_ast_list_entries`

## 6. 消费者块

- `[BR-AG-DATA-001/005 + BR-AST-DATA-002]` `src-tauri/src/ag/memory_assembly.rs::assemble_workspace_memory_message`
- `[BR-AG-TURN 工具]` `src-tauri/src/ag/action_providers/mod.rs` 的 `ast.*` 工具
- `[BR-SYS-DATA-007-API-AST-AST-MEMORY-002]` `src/services/astService.ts::listMemoryEntries`
- `src/components/ws/MemoryPanel.tsx`

## 7. 路径上的空规则块

无新增 `rules: []` 块；`MemoryPanel.tsx` 新增管理面代码块需补 `@GOV`。

## 8. boundary 假设

- workspace 隔离：所有项目级读写必须带 `workspace_id`；本次新增的 update/enable/revoke 也带 `workspace_id`，避免仅凭 entryId 跨工作区修改。
- 撤销终态：`revoke` 只接受 `status='active'`，撤销后不再供给，无路径改回 active。
- 去重/上限：同 `workspace_id + memory_kind + content` 的 active 条目不重复写；active 上限 200，超限返回明确错误。
- 自动注入：`supply` 仅返回 `active AND enabled=1`；空集不注入；总 AST 预算仍 ≤250 tok。

## 9. 运行时假设

- `memory_entries` 已存在（v2 建表），v28 追加 `enabled` 列与索引；旧数据默认 `enabled=1`，不丢失。
- `MemoryInjection` 增加 `entry_id` / `scope` / `enabled` 为加法字段；AG 侧只消费 `memory_kind` / `content`，不破坏现有装配。
- 前端未注册的新 IPC 在 `lib.rs` 补路由前不可调用；本单先完成其他文件，`lib.rs` 留待 EMB 提交后补。

## 10. 疑似不变量破坏

- **跨工作区**：新增 update/enable/revoke 若只按 entryId 更新会越权；对策：SQL 同时限定 `workspace_id`。
- **撤销不可复活**：`set_enabled(1)` 不得作用于 revoked；对策：SQL 仅 `status='active'`。
- **注入预算**：新增管理面不得改变 `max_ast_memory_tokens=250`；对策：保留现有常量与 `memory_assembly` 封顶。
- **IPC 双射**：新增 5 条 command 必须与 dispatch 双射；`lib.rs` 脏态期间不注册，待 EMB 提交后补并跑 `ipc::system_tests`。

## 11. 验证计划

- `cargo check --manifest-path src-tauri/Cargo.toml --lib`（0 warning）。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ast::` 与 `-- ag::memory_assembly`（CRUD/启停/去重/200 上限/撤销终态/entryId/隔离/预算）。
- `npx tsc --noEmit`、`npm run check:colors`（`--swatch` 为 EMB 截屏标注器 inline 运行时变量，已加入 audit `RUNTIME_VAR_PATTERNS`，避免改 EMB 的 CSS 文件）。
- `npx vitest run src/components/ws/MemoryPanel.test.tsx src/components/ws/WorkspaceUI.test.tsx`。
- `npm run test:governance`、`npm run governance:audit`。
- `ipc::system_tests` 在 `lib.rs` 补路由后执行。

## 文件范围控制

允许修改的文件见 `.governance/scopes/AST-MEM-UI-01.json`。
`src-tauri/src/lib.rs` 因 EMB-SCREEN-CAPTURE-01 未提交脏态，暂不纳入；待其提交后补 5 条 `ast.*` 路由注册。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（AST-MEM-UI-01）：项目记忆管理闭环 + entryId 断链 + 文档回写 + 卫生约束；锁定不触碰 EMB 文件与 lib.rs |
