---
文档编号：WS-CLEAN-01
文档状态：A
负责模块：WS
文档职责：Issue Trace —— 工作区移除弹窗真实接线（去占位）与 FileTree 旧菜单引用收口
上游约束：ADU.md §6、ADP.md §3.1、BR-WS-PERSIST-002、A-WS-M-T-01 §7、全应用去占位审计
直接承接：2026-12-10 人类任务单 WS-CLEAN-01
使用边界：仅改 WS 归属文件、必要 ws IPC 与既有 shell 测试中的占位断言；不碰 settings/ed/ag/de/prv
变更要求：范围扩展走 ADP §3.3；文档状态保持 A
---

# Issue Trace — WS-CLEAN-01

## 1. 任务目标与范围

`WorkspaceRemoveDialog` 在欢迎页与左侧工作区菜单两处真实入口暴露，但确认后只显示
「占位：移除功能待接入」，不修改最近列表、workspace.db 或 `.binder`。本单把它接到真实后端：

- **从最近列表移除**：软移除（新增 `workspaces.removed_from_recent` 列），保留 `.binder`、
  workspace.db 历史与磁盘文件；再次打开同一目录复用原 workspace_id 并回到列表。
- **删除本地工作区数据**：事务内删除该 workspace 全部 `workspace_id` 维度数据与注册行，
  再删除 `<root>/.binder`；磁盘文档文件保留，二次确认（勾选）后才可执行。
- 移除活动 workspace 时安全退到欢迎页（前端清下游 store 并投影 null）。

同时把 `FileTree` 顶部「＋」新建格式下拉从 `components/shell/ContextMenu` 迁移到
`components/ui/ContextMenu`，使 `src/components/ws/` 不再依赖 shell 兼容壳。

## 2. 涉及模块与静态规则

- 模块：WS（owner）；SYS 仅承接既有 Dialog / IPC 基础设施，不修改。
- 规则：`BR-WS-PERSIST-002`（workspace 控制态持久化与单活动不变量）、
  `BR-SYS-PERSIST-001`（版本化迁移契约）、`BR-SYS-OBS-002`（统一错误形状）、
  `X-FORBID-007`（前端不复制后端权威状态）、`X-SEQ-002`（Service→command→Rust 分层）。
- 链路：`DATA-MIGRATE`（workspaces 控制态）、`WS-FS`（移除后的下游 store 复位）。
- 新增 `workspaces.removed_from_recent` 需 schema v33 迁移；新增 4 个 @GOV 代码块。

## 3. 允许修改与禁止触碰边界

允许修改：

- `src/components/ws/WorkspaceRemoveDialog.tsx`：真实 hide/purge 调用、busy/error、二次确认。
- `src/components/ws/FileTree.tsx`：`＋` 下拉改用 `ui/ContextMenu`。
- `src/components/ws/WorkspaceUI.test.tsx`：Dialog hide/purge/error 与 FileTree 下拉用例。
- `src/components/shell/ShellComponents.test.tsx`：仅更新双入口测试中已删除的占位断言（测试性必要改动）。
- `src/styles/shell.css`：删除占位注释与 `.wsremove-placeholder`，补 error 态样式。
- `src/services/workspaceService.ts`：新增 `removeWorkspace`。
- `src-tauri/src/db/mod.rs`：schema v33 迁移与迁移测试。
- `src-tauri/src/workspace/lifecycle.rs`：软移除 / 物理清理实现与测试。
- `src-tauri/src/workspace/routes.rs`：`ws.remove_workspace` 路由与 `.binder` 清理。
- `src-tauri/src/lib.rs`：注册 / 分发 / workspace 边界清理清单。
- `docs/00_core/A-CORE-C-R-01_ADUS.md`：`governance:generate` 产物。
- `scripts/test_governance.test.mjs`：WS 前端用例基线计数同步。
- 治理留痕：本 Issue Trace、Scope、`active_scope.json`。

禁止修改：

- `src/components/settings/**`、`src/components/ed/**`、`src/components/ag/**`、
  `src/components/de/**`、`src/components/prv/**`。
- `src/services/commandRegistry.ts`、`src/components/ui/ContextMenu.tsx`。
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、APC。

## 4. 验证计划

- `grep -rn '占位' src/components/ws/` → 0
- `npx tsc --noEmit`
- WS Vitest：`WorkspaceUI.test.tsx`、`workspaceRuntime.test.ts`、`workspaceService.switch.test.ts`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib workspace::` 与 `db::`
- `npm run test:governance`、`npm run governance:audit`
- `npm run test:plan` / `test:related`（按实际 changed_files）
- 重点断言：hide 后最近列表消失但历史行仍在、再打开复用 workspace_id；purge 后注册行与
  workspace 维度数据清除、`.binder` 删除、磁盘文档保留、其他 workspace 不受影响。

## Scope Lock

- 允许修改：见 `.governance/scopes/WS-CLEAN-01.json`（机器可读 Scope 为准）。
- 禁止修改：`src/components/settings/**`、`src/components/ed/**`、`src/components/ag/**`、`src/components/de/**`、`src/components/prv/**`、`src/services/commandRegistry.ts`、`src/components/ui/ContextMenu.tsx`、`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`。
