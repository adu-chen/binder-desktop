---
文档编号：WS-IC-04
文档状态：A
负责模块：WS
文档职责：Issue Trace —— 文件树空白区与目录/文件节点右键菜单接入 CommandRegistry / SurfaceContextMenu
上游约束：ADU.md §6、ADP.md §3.1、A-WS-M-T-01、AUD-INTERACTION-CHROME-01 P0-3/P0-7、SYS-IC-W1
直接承接：2026-12-10 人类任务单 WS-IC-04
使用边界：仅改 FileTree.tsx / FileTreeNode.tsx / WorkspaceUI.test.tsx 与 WS 基线计数；不改 commandRegistry、ui/ContextMenu、ed、shell、src-tauri
变更要求：范围扩展走 ADP §3.3；文档状态保持 A
---

# Issue Trace — WS-IC-04

## 1. 任务目标与范围

AUD-INTERACTION-CHROME-01 的 P0-7 指出：FileTree 空白区没有右键菜单（右键会落回
WKWebView 原生菜单，P0-3），目录节点只有「在此新建文件 / 删除」两项，能力声明停留在
组件内联 `useMemo`，未接入 SYS-IC-W1 落地的 CommandRegistry / SurfaceContextMenu。

本单把文件树三个业务面 `fileTree.empty` / `fileTree.folder` / `fileTree.file` 统一接入
声明式命令注册表，并补齐目录节点既有操作：

- 空白区：新建文件、新建文件夹、刷新文件树；
- 目录节点：新建文件、新建文件夹、重命名、展开/折叠、删除；
- 文件节点：保持既有打开/重命名/编辑草稿/导出/复制路径/放弃未保存修改/删除能力。

所有菜单项由 CommandDef 的 `contextMenus` 声明，经 `SurfaceContextMenu` 渲染，
快捷键列（若有）由注册表 `formatShortcut` 派生，不在组件内硬编码。

## 2. 涉及模块与静态规则

- 模块：WS（owner）、SYS（仅消费 SYS-IC-W1 已有 CommandRegistry / ui/ContextMenu API）。
- 规则：`BR-WS-DATA-001`（文件树投影与选中态真源）、`BR-SYS-DATA-017`（交互 Chrome 单一命令与右键菜单真源）、`X-FORBID-007`（不复制业务状态，动作复用既有命令面）。
- 链路：`WS-FS`（文件树投影/打开/资源操作入口）、`SYS-UI-BRIDGE`（命令注册与菜单解析）。
- 不新增 RULE / CHAIN / CONSTRAINT / TERM，不新增 @GOV 块与导出符号。

## 3. 允许修改与禁止触碰边界

允许修改：

- `src/components/ws/FileTree.tsx`：注册 fileTree.* 命令、空白区 onContextMenu、菜单目标状态与动作桥接。
- `src/components/ws/FileTreeNode.tsx`：右键回调补充分支元信息（展开态 / 是否只读预览），不改节点投影语义。
- `src/components/ws/WorkspaceUI.test.tsx`：补三面菜单渲染与点击回调用例。
- `scripts/test_governance.test.mjs`：同步 WS 前端用例基线计数。
- `.governance/issues/WS-IC-04.md`、`.governance/scopes/WS-IC-04.json`、`.governance/active_scope.json`：治理留痕。

禁止修改：

- `src/services/commandRegistry.ts`、`src/components/ui/**`：SYS 所有权，只消费不改造。
- `src/components/ed/**`、`src/shell/**`、`src-tauri/**`：本单无授权。
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、APC/ADUS：治理控制面。

## 4. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/components/ws/WorkspaceUI.test.tsx src/services/workspaceRuntime.test.ts src/services/workspaceService.switch.test.ts`
- `npm run test:governance && npm run governance:audit`（exit 0 / 0 findings）
- `npm run test:plan -- --files <changed_files>` 与同输入 `npm run test:related`
- 重点断言：空白区菜单含新建文件/新建文件夹/刷新；目录菜单含新建文件/新建文件夹/重命名/展开或折叠/删除；文件菜单含打开/重命名/复制路径/导出/删除；点击回调落到既有 wsService / edService / store。

## Scope Lock

- 允许修改：见 `.governance/scopes/WS-IC-04.json`（机器可读 Scope 为准）。
- 禁止修改：`src/services/commandRegistry.ts`、`src/components/ui/**`、`src/components/ed/**`、`src/shell/**`、`src-tauri/**`、`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`docs/00_core/A-CORE-C-R-01_ADUS.md`。
