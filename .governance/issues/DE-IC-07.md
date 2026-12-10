---
文档编号：DE-IC-07
文档状态：A
负责模块：DE
文档职责：Issue Trace —— DiffCard 右键迁移至 CommandRegistry / SurfaceContextMenu，并隔离外层消息菜单冒泡
上游约束：ADU.md §6、ADP.md §3.1、A-DE-M-T-01、AUD-INTERACTION-CHROME-01（W4 / IC-11）
直接承接：2026-12-10 人类派单 DE-IC-07
使用边界：只改 DiffCard 与既有 DiffReview 测试；不改 commandRegistry/ui/shell/ag/ed/ws/prv/src-tauri
变更要求：仅改 Scope allowed_files；未新增 it()，不改 DE 基线 110
---

# Issue Trace — DE-IC-07

## 1. 用户可见症状

DiffCard 仍使用 `shell/ContextMenu` 的旧菜单，只在 pending 可裁决态显示「接受/拒绝」；没有「定位到文档」「展开/收起详情」「复制修改后内容」，且右键事件未 `stopPropagation`，在 Agent 会话流中会继续冒泡到 `MessageList` 的 `agent.message` 菜单。

## 2. 入口点

- `src/components/de/DiffCard.tsx`：`onContextMenu`、`ctxMenu` 状态、`shell/ContextMenu` 引入与底部菜单渲染。
- `src/components/de/DiffReview.test.tsx`：DiffCard 右键用例。

## 3. 相关规则

- `BR-DE-STATE-001`（DiffCard 状态投影）
- `BR-DE-DATA-001`（Diff 裁决）
- `BR-SYS-DATA-017`（CommandRegistry / 统一右键，只消费不修改）
- `X-FORBID-007`（不持有权威业务状态；命令从 `ctx.target` 读快照）
- 未新增规则；无 RULE_MISSING。

## 4. 相关链路

`DE-DIFF`、`SYS-UI-BRIDGE`。

## 5. 生产者块

- `BR-DE-DATA-001` 接受/拒绝块（deService，既有）。
- `BR-DE-STATE-001` 卡片状态块（deStore，既有）。

## 6. 消费者块

- `SurfaceContextMenu` 消费 `de.diff_card.*` 命令；`CommandRegistry` 全局 dispatcher 消费菜单项。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；本单不新增导出符号，无需 governance:generate。

## 8. boundary 假设

- 命令 `run` 只调用既有 `runCardAction` / `onLocate` / `setExpanded` / `navigator.clipboard`，不改变裁决 boundary → 成立。
- `ctx.target` 仅为当前右键卡片的动作/状态快照，不成为业务真源 → 成立。

## 9. 运行时假设

- `SurfaceContextMenu` 在 `resolveSurfaceMenu` 返回空数组时不渲染 → 成立。
- 模块级单例注册只执行一次；N 张 DiffCard 不重复注册 → 成立。
- `event.stopPropagation()` 阻止父容器 `agent.message` 菜单 → 成立。

## 10. 疑似不变量破坏

- 若 `stopPropagation` 遗漏 → 会话流外层菜单会误触；本单在 handler 首行处理。
- 若 `readonly/pending/previewQueued/batch` 条件遗漏 → 接受/拒绝会出现在不可裁决态；命令 `when` 使用同一 `canAdjudicate` 快照。
- 若复制空内容 → 菜单项仅在 `readableAfter` 非空时显示。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/components/de/DiffReview.test.tsx`
- `npm run test:governance`（DE 基线 110 不变）
- `npm run governance:audit`（0 findings）
- 不新增 `it()`，不修改 scripts/test_governance.test.mjs。
