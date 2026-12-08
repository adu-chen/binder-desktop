---
文档编号：AST-MEM-USER-01
文档状态：A
负责模块：AST
文档职责：AST 本机全局用户级写作偏好（user_memory_entries，仅 preference/style，无 workspace_id）与供给预算融合
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、AGENTS.md、A-AST-M-D-01、A-AST-M-T-01、A-AST-I-P-01、A-SYS-I-P-01
直接承接：src-tauri/src/ast/user.rs、src-tauri/src/ast/supply.rs、src-tauri/src/ag/memory_assembly.rs、src-tauri/src/ag/action_providers/mod.rs、src/services/astService.ts、src/components/ws/MemoryPanel.tsx
使用边界：用户级仅 preference/style；绝不接受 fact/session_context；不云同步、不做账号级隔离；不触碰 EMB 在飞文件
变更要求：完成后保留文档状态 A；不执行 git commit
---

# Issue Trace — AST-MEM-USER-01（本机全局用户级写作偏好）

## 1. 用户可见症状

1. 写作偏好（如“全文禁用感叹号”“固定第二人称”）只能在单个项目里重复登记；换项目后 Agent 不再记得。
2. 面板无法区分“所有项目都生效”的偏好与“仅本项目”的约定，用户不敢把跨项目偏好写进项目记忆。

## 2. 入口点

- 前端：`src/components/ws/MemoryPanel.tsx` 的「所有项目（用户偏好）」段与新建作用域选择。
- IPC：`ast.create_entry` / `ast.list_entries` 的 `scope` 字段。
- Agent 工具：`src-tauri/src/ag/action_providers/mod.rs::ast.save_preference` 的可选 `scope="user"`。
- 供给：`src-tauri/src/ast/supply.rs::supply_with_trace` 合并用户级 + 项目级；`src-tauri/src/ag/memory_assembly.rs::load_ast_memory_section` 执行 100/150 tok 拆分。

## 3. 相关规则

- `BR-AST-DATA-001`（项目级 workspace 隔离）
- `BR-AST-DATA-002`（active + enabled 供给、类型优先级、空集不注入；本次扩展用户级合并与 100/150 预算）
- `BR-AST-DATA-003`（新增：用户级写作偏好——仅 preference/style、无 workspace_id、本机全局、删除即全局停止）
- `BR-AST-DATA-004`（新增：记忆卫生——去重、active 上限）
- `BR-AST-STATE-001`（撤销终态不可复活）
- `BR-SYS-PERSIST-001`（v29 迁移）
- `X-SHARED-001`（`MemoryInjection` 增加 scope/entry_id/enabled 经 SYS 结构定义）

## 4. 相关链路

`AST-MEMORY` → `AG-TURN`（用户级 + 项目级合并注入）；`IPC-CALL`（管理面）；`DATA-MIGRATE`（v29）。

## 5. 生产者块

- 新增 `src-tauri/src/ast/user.rs`：`list_active` / `list_manageable` / `create_memory` / `update_memory` / `set_enabled` / `revoke_memory`（全部 `@GOV`，承接 BR-AST-DATA-003/004、BR-AST-STATE-001）
- `src-tauri/src/ast/supply.rs::supply_with_trace`（用户级在前、项目级在后）
- `src-tauri/src/db/mod.rs` v29 `user_memory_entries` 表
- `src-tauri/src/types/mod.rs::MemoryInjection` 增加 `entry_id` / `scope` / `enabled`

## 6. 消费者块

- `src-tauri/src/ag/memory_assembly.rs::load_ast_memory_section`（100/150 tok 拆分、DATA-ONLY 围栏）
- `src-tauri/src/ag/action_providers/mod.rs::ast.save_preference` / `ast.list_entries` / `ast.revoke_memory`
- `src/services/astService.ts` 与 `src/components/ws/MemoryPanel.tsx` 两段式面板

## 7. 路径上的空规则块

无新增 `rules: []` 块；`user.rs` 新文件全部块带 `BR-AST-*`。

## 8. boundary 假设

- 用户级条目无 `workspace_id`；`list_active` 不接受 workspace 参数，从结构上杜绝“按项目误查”。
- `user` scope 的 `memory_kind` 在 SQL CHECK 与 Rust 校验双重限制为 `preference|style`；`fact`/`session_context` 一律拒绝。
- 用户级删除（revoke）后立即停止所有 workspace 的供给；不可复活。
- 供给拆分：用户级 ≤100 tok、项目级 ≤150 tok，总计 ≤250 tok；空集不注入；DATA-ONLY 围栏不变。

## 9. 运行时假设

- v29 迁移在既有 `workspace.db` 上追加新表，不重建 `memory_entries`；旧数据保留。
- `MemoryInjection` 的加法字段对 AG 现有消费兼容；`memory_assembly` 只按 `scope` 分流预算。
- 新建用户级条目默认 `enabled=1`；`status='active'`；`origin_turn` 记 `manual:user` 或 `explicit-action:<turn>`。

## 10. 疑似不变量破坏

- **跨工作区泄漏**：用户级条目对所有项目可见；若允许 `fact`，项目私密事实会串档。对策：SQL CHECK + Rust 双重类型限制，面板仅展示 preference/style。
- **预算超限**：用户级与项目级各自封顶后，总计不得超过 250；对策：`memory_assembly` 分别计数并在 100/150 处截断。
- **撤销复活**：用户级 `set_enabled` 不得作用于 revoked；对策：SQL 限定 `status='active'`。
- **测试归属**：新增 `MemoryPanel.test.tsx` 需归 AST，避免被 WS 的 `src/components/ws/**` 误判。

## 11. 验证计划

- `cargo test --lib -- ast::`（用户级 CRUD/类型拒绝/去重/100 上限/撤销/跨 workspace 可见）+ `-- ag::memory_assembly`（100/150/250 预算、DATA-ONLY、空集）。
- `npx vitest run src/components/ws/MemoryPanel.test.tsx`（两段式、作用域选择、用户级提示）。
- `npx tsc --noEmit`、`npm run check:colors`（`--swatch` 运行时变量走 audit `RUNTIME_VAR_PATTERNS`，不触碰 EMB 样式文件）、`npm run test:governance`、`npm run governance:audit`。
- `ipc::system_tests` 在 `lib.rs` 补路由后执行。

## 文件范围控制

允许修改的文件见 `.governance/scopes/AST-MEM-USER-01.json`。
`src-tauri/src/lib.rs` 因 EMB-SCREEN-CAPTURE-01 未提交脏态，暂不纳入；待其提交后补 5 条 `ast.*` 路由注册。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（AST-MEM-USER-01）：user_memory_entries、仅 preference/style、100/150 tok 拆分、两段式面板；锁定不触碰 EMB 文件与 lib.rs |
