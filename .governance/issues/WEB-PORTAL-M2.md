---
文档编号：WEB-PORTAL-M2
文档状态：A
负责模块：WEB
文档职责：Binder 门户 M2（第二幕状态轨、第三幕局部修改）的修改前溯源与 Scope Lock
上游约束：ADU.md §6、ADP.md §3.1/§5、APC §4.1、WEB-PORTAL-M0/M1 Issue Trace
直接承接：site/src/islands/ledger.ts、inline.ts、对应 state 与测试
使用边界：仅约束 M2；M3 边界/封底、M4 发布不在本记录内
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — WEB-PORTAL-M2（状态轨 + 局部修改）

## 1. 用户可见症状

第二幕仍是静态轨与静态收据：没有正常路径、冲突路径、保存推进，8 态标本也不会随进度高亮。第三幕只有静态弹窗示意：桌面不能拖选、移动端不能点选，润色/精简/扩写没有 400ms 预览与 Apply，纠错没有“无修改”反馈。390 下 03 幕标题仍出现“卡。”孤行。

## 2. 入口点

- `site/src/main.ts` → `mountLedger([data-island="ledger"])` / `mountInline([data-island="inline"])`。
- 第二幕：`site/src/islands/ledger.ts` + `ledger-state.ts`；控件 `[data-ledger="controls"]`。
- 第三幕：`site/src/islands/inline.ts` + `inline-state.ts` + `content/inline-demo.ts`；目标 `[data-inline="target"]`。
- 构建/测试：`npm run site:build`、`npm run site:test`。

## 3. 相关规则

无运行时 `BR-*` / `X-*` 规则适用。WEB 为分发面，不进入 `src/` @GOV 规则图；约束来自 APC §4.1、测试注册表、M0 token/对比度契约与 M2 交互不变量。

不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

无产品链路。第二幕链：`accept → applying(240ms) → accepted → save → saved` / `conflict → regenerate`。第三幕链：`select → choose → generating(400ms) → preview/nochange → apply/reset`。

## 5. 生产者块

无 @GOV。新增：

- `ledger-state.ts` / `inline-state.ts`：纯状态机与 8 态映射；
- `ledger.ts` / `inline.ts`：DOM、计时、定位、焦点、aria；
- `content/inline-demo.ts`：示范句与三条预置结果 + 纠错无修改结果。

## 6. 消费者块

无 @GOV。消费者：`site/index.html` 的静态初始态、`site/src/main.ts`、两个新测试文件、既有站点契约测试。

## 7. 路径上的空规则块

无。不新增 `rules: []`。

## 8. boundary 假设

无 @GOV boundary。静态初始态假设：第二幕初始 pending 收据与控件占位可读；第三幕无 JS 时段落/对照表可读，弹窗默认隐藏。JS 只增强，不在首屏重排。

## 9. 运行时假设

- 第二幕：accept 后 240ms 落 accepted；save 才到 saved；冲突路径不触发计时器。
- 第三幕：非纠错选项 400ms 后出预览；纠错只出“未发现”消息，无 Apply。
- 桌面弹窗在页边（>1024），移动端（≤1024/粗指针）贴在选区下方；不遮住选区正文。
- 无网络、无模型调用；所有结果为本地常量。

## 10. 疑似不变量破坏

- 不改 `src/` / `src-tauri/`；不改桌面构建；不新增依赖。
- 28 个 token、6 组对比度、M1 hero 行为与 CLS 0 不回退。
- 第二幕控件占位与按钮同高，第三幕弹窗绝对定位；首屏初始 CLS 仍为 0。
- 03 幕孤行用字阶/字距修正，不加硬 `<br>`。
- 无 JS 时静态内容完整可读；第二幕控件显示“启用 JavaScript”，第三幕弹窗不出现。

## 11. 验证计划

- `npm run site:check` / `site:build` / `site:test`。
- `ledger-state.test.ts`：pending→applying→accepted→saved、冲突、重置、240ms 常量、8 态映射。
- `inline-state.test.ts`：select→choose→generated→preview/nochange→apply/reset、400ms 常量、纠错无 Apply、结果表完整性。
- CDP 1440/390：第二幕正常/冲突路径、收据文案、8 态高亮；第三幕桌面拖选、移动端点选、弹窗下方、Apply/重置；03 标题单行；CLS 0；无横向溢出；无 console error。
- `test:plan -- --files <M2 files>`；仓库级 `test:related` 的既有阻断按 Owner 放行口径记录。

## Scope Lock

- task_type: `CODE_CHANGE`
- governance_phase: `IMPLEMENTATION`
- confirmation: `YES`
- authorization: 2026-12-05 项目 Owner 明确回复：“正式放行进入 M2 阶段（第二幕与第三幕互动实现）……实现 `site/src/islands/ledger.ts`……`inline.ts`……补齐 `inline-state.test.ts` 与状态轨单测，同步更新 `.governance/test-governance.json` 中 `WEB` 模块的测试文件预算。延续既有规则，不碰并行主应用工作包的 `src/` 治理项。”
- scope_reason: M1 已验收；M2 只增强 `site/` 第二、三幕，不改主工程、不新增依赖。

允许修改：

- `.governance/issues/WEB-PORTAL-M2.md`
- `.governance/test-governance.json`（WEB 测试文件预算 2 → 4）
- `site/index.html`
- `site/src/main.ts`
- `site/src/islands/ledger.ts`（新增）
- `site/src/islands/ledger-state.ts`（新增）
- `site/src/islands/inline.ts`（新增）
- `site/src/islands/inline-state.ts`（新增）
- `site/src/content/inline-demo.ts`（新增）
- `site/src/styles/site.css`
- `site/tests/ledger-state.test.ts`（新增）
- `site/tests/inline-state.test.ts`（新增）
- `site/tests/site-contract.test.ts`
- `site/README.md`

禁止修改：

- `src/**`、`src-tauri/**`、`cloud/**`
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、ADUS
- `docs/01_modules/**`、`.governance/active_scope.json`
- `scripts/**`（含既有测试基线断言）
