---
文档编号：WEB-PORTAL-M1
文档状态：A
负责模块：WEB
文档职责：Binder 门户 M1（首屏交互沙盒、状态机、移动端裁剪）的修改前溯源与 Scope Lock
上游约束：ADU.md §6、ADP.md §3.1/§5、APC §4.1、WEB-PORTAL-M0 Issue Trace
直接承接：site/src/islands/hero.ts、state.ts、content/proposals.ts、site/tests/hero-state.test.ts
使用边界：仅约束 M1；M2 状态轨/局部演示、M3 边界/封底、M4 发布不在本记录内
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — WEB-PORTAL-M1（首屏交互沙盒）

## 1. 用户可见症状

M0 的首屏只能看不能裁决：待裁决卡仍是静态占位，接受/拒绝/保存/下一条都不可用；390 视口把六段全文一次铺开，裁决卡落在很深的折叠线以下。访客无法在 3 秒内摸到“接受 ≠ 保存”的手感。

## 2. 入口点

- 浏览器入口：`site/src/main.ts` → `mountHero(root)`（`[data-island="hero"]`）。
- 状态入口：`site/src/islands/state.ts::reduceHero`；内容源：`site/src/content/proposals.ts`。
- 交互入口：卡片 `[data-hero="actions"]` 的事件委托；键盘 `keydown`（Enter / Backspace / ⌘S）。
- 构建入口：`npm run site:build`；测试入口：`npm run site:test` / `npx vitest run site/tests/hero-state.test.ts`。

## 3. 相关规则

无运行时 `BR-*` / `X-*` 规则适用。WEB 仍是分发面，不进入 `src/` 的 @GOV 规则图。约束来自：

- APC §4.1 的 WEB 边界；
- `.governance/test-governance.json` 的 WEB 归属与 2 个测试文件预算；
- M0 的 token/对比度契约与站点契约测试；
- 本次新增的首屏状态机不变量（见第 10 项）。

不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

无产品链路。交互链：`DOM event → keyToHeroEvent → reduceHero → render → 240ms timer → apply_done`；构建链：`site:check → tsc → vite build`。

## 5. 生产者块

无 @GOV。新增生产者：

- `site/src/content/proposals.ts`：六段《合页》与三条预置提案；
- `site/src/islands/state.ts`：纯状态机与键盘映射；
- `site/src/islands/hero.ts`：DOM 渲染与副作用（timer、focus、aria-live）。

## 6. 消费者块

无 @GOV。消费者：`site/index.html` 的静态初始态、`site/src/main.ts`、`site/tests/hero-state.test.ts`。

## 7. 路径上的空规则块

无。不新增 `rules: []` 块，不改动既有 @GOV。

## 8. boundary 假设

无 @GOV boundary。静态初始态假设：`index.html` 里的 p2 diff 必须与 `PROPOSALS[0].segments` 一致，否则无 JS 可读性与水合一致性破裂；由内容单测和站点契约测试共同约束。

## 9. 运行时假设

- 无网络、无模型调用、无 localStorage；三条提案是本地常量，断网可玩。
- 240ms 是接受往返的最小可感时长，不是模型延迟；除此之外没有等待。
- 交互只在 `[data-island="hero"]` 内监听键盘；不劫持全页 Backspace/⌘S。
- 初始 HTML 已含完整文稿与待裁决卡；JS 只增强，不在首屏重排。
- `prefers-reduced-motion` 下进度条不动画，但状态仍按 240ms 落定。

## 10. 疑似不变量破坏

- 不改 `src/` / `src-tauri/`；不改桌面构建；不新增依赖。
- 28 个共享 token 与 6 组对比度保持不变。
- 无 JS 静态页完整可读；390 裁剪只在 JS 增强后生效，由 `<noscript>` 还原全文。
- 首屏 CLS = 0：水合不改变卡片/稿纸的初始高度；切换提案后的重排只发生在用户输入之后。
- 接受只进入 `accepted`（已接受·待保存），保存才写 `saved`；未保存提案可继续下一条，并在队列条保留“待保存”标记。

## 11. 验证计划

- `npm run site:check`：token/字体/对比度不回退。
- `npm run site:build`：`tsc -p site/tsconfig.json` 0 error；Vite 产出。
- `npm run site:test`：`hero-state` 状态机/键盘/内容完整性 + 既有站点契约。
- `npx vitest run site/tests/hero-state.test.ts`：定向单测。
- CDP 实测 1440/390：`scrollWidth === innerWidth`；`PerformanceObserver` CLS = 0；无 JS 时 HTML 含六段与待裁决卡。
- `test:plan -- --files <M1 files>`：WEB 映射到两个站点测试；`test:related` 的仓库级阻断沿用 M0 已确认的并行工作包归属。

## Scope Lock

- task_type: `CODE_CHANGE`
- governance_phase: `IMPLEMENTATION`
- confirmation: `YES`
- authorization: 2026-12-05 项目 Owner 明确回复：“解除 SC-04 阻断，直接放行 M1……实现 `site/src/islands/hero.ts`、`state.ts` 与 `content/proposals.ts`……补齐 `hero-state.test.ts` 状态机与键盘单测，确保 CLS = 0 且无 JS 时静态稿纸与待裁决卡完整可读。”
- scope_reason: M0 已阶段性验收；M1 只增强 `site/` 首屏，不改主工程、不新增依赖。

允许修改：

- `.governance/issues/WEB-PORTAL-M1.md`
- `.governance/test-governance.json`（WEB 测试文件预算 1 → 2）
- `site/src/main.ts`（新增）
- `site/src/islands/hero.ts`（新增）
- `site/src/islands/state.ts`（新增）
- `site/src/content/proposals.ts`（新增）
- `site/index.html`（首屏水合点、移动端裁剪、noscript）
- `site/src/styles/site.css`（交互态、队列条、移动端裁剪）
- `site/tsconfig.json`（纳入 `src` 类型检查）
- `site/tests/hero-state.test.ts`（新增）
- `site/tests/site-contract.test.ts`（补静态可读/结构断言）
- `site/README.md`（M1 状态）

禁止修改：

- `src/**`、`src-tauri/**`、`cloud/**`
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、ADUS
- `docs/01_modules/**`、`.governance/active_scope.json`
- `scripts/**`（含既有测试基线断言）
