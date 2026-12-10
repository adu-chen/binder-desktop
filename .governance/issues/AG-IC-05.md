# Issue Trace: AG-IC-05

- **Task ID**: `AG-IC-05`
- **Owner Module**: `AG`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Baseline**: `.governance/audits/AUD-INTERACTION-CHROME-01.md`（P0-3 / W4 IC-10）；前置 `SYS-IC-W1`（c246e2d8）已提供 commandRegistry 三个 agent surface 与 ContextMenu/SurfaceContextMenu。
- **状态**: 完成，`confirmation: YES`。

## 1. 交付

1. **消息气泡**（`agent.message`，MessageList）：
   - 有效文本选区时显示「复制所选内容」（`Mod+C`，`when(ctx.selectionText)` 控制）；
   - 通用「复制整条消息」复用既有 `copyMessagesText`（含已复制状态）；
   - 未新增任何后端未实现的占位操作。
2. **代码块**（`agent.codeblock`，CodeBlock）：
   - `onContextMenu` 阻止冒泡（`event.stopPropagation()`），不触发消息气泡菜单；
   - 选区显示「复制所选代码」，通用「复制全部代码」；命令模块级单例注册，避免每个代码块重复注册。
3. **会话列表**（`agent.session`，AgentSessionsPanel）：
   - 「切换到此会话」→ `handleSelectSession`（含悬浮聚焦自愈分支）；
   - 「聚焦独立浮窗」仅 `floatingSessionIds` 命中时显示 → `focusAgentSessionWindow`；
   - 「关闭会话」→ 既有 `handleCloseSessionWindow`；
   - 分隔组「删除会话」（`danger: true`）→ 既有 `requestDeleteSession` 确认弹窗；`running` 时 `disabled`。
4. **Composer**：未改动；原生输入框继续由全局右键守卫放行系统菜单（任务未要求非原生可编辑区扩展）。

## 2. 验证（实跑）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | **0 error** |
| `npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts` | **232 passed**（新增 3 条：消息菜单/选区复制、代码块阻止冒泡+复制、会话菜单+运行中禁用删除） |
| `npm run test:governance` | **52 passed，findings: []**（AG 前端基线 253→256） |
| `npm run governance:audit` | **passed（EXIT 0 / 0 findings）** |

## 3. 未决

- 无。未修改 `commandRegistry.ts` / `src/components/ui/**` / `src/shell/**` / `src-tauri/**`。
