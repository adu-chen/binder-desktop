---
文档编号：WEB-PORTAL-M0
文档状态：A
负责模块：WEB
文档职责：Binder 门户 M0（治理登记、站点骨架、视觉契约）的修改前溯源记录与 Scope Lock 依据
上游约束：ADU.md §6、ADP.md §3.1/§5、APC §4.1/§12
直接承接：site/ 骨架、28-token 快照、check-tokens/check-contrast、WEB 测试映射、APC §4.1 登记
使用边界：仅约束 M0；M1 首屏沙盒、M2 状态轨与局部演示、M3 边界/封底、M4 发布不在本记录内
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — WEB-PORTAL-M0（门户 M0：治理登记与可校验骨架）

## 1. 用户可见症状

门户目前没有代码位置、模块归属与视觉契约：`site/` 不存在，`test:plan` 无法把门户变更映射到任何模块，APC 也没有登记分发面。任何后续门户改动都会成为“未映射可执行源”或游离于测试治理之外。

## 2. 入口点

- 构建：`npm run site:build` → `node site/tools/check-tokens.mjs` → `node site/tools/check-contrast.mjs` → `tsc -p site/tsconfig.json` → `vite build --config site/vite.config.ts`。
- 页面：`site/index.html` 与 `site/src/styles/site.css`。
- 测试：`site/tests/site-contract.test.ts`（Vitest）。
- 选择器：`npm run test:plan -- --files ...` / `npm run test:related -- --files ...`。

## 3. 相关规则

无运行时 `BR-*` / `X-*` 规则适用。门户是分发面，不是桌面运行时行为，不进入 `src/` 的 @GOV 规则图。其治理约束来自三处：

- APC §4.1 新增 `WEB` 职责与“不进入桌面运行时 @GOV 扫描”的边界说明；
- `.governance/test-governance.json` 的 `WEB` 模块归属、layer 与文件预算；
- `site/tools/check-tokens.mjs` / `check-contrast.mjs` 的视觉契约。

不新增 RULE / CHAIN / CONSTRAINT / TERM；`RULE_MISSING` 不适用（没有待映射的业务规则）。

## 4. 相关链路

无产品链路。构建链为 `site:check → site:build`；治理链为 `WEB source_globs → WEB test_globs → site:test → governance:audit`。

## 5. 生产者块

无既有 @GOV 块。新增的生产者只有：

- `site/src/styles/tokens.css`：28 个共享设计 token 的快照；
- `site/tools/check-tokens.mjs` / `check-contrast.mjs`：token 同源与对比度校验。

## 6. 消费者块

无既有 @GOV 块。消费者为：

- `site/index.html` / `site/src/styles/site.css`：消费 token 快照；
- `site/tests/site-contract.test.ts`：消费校验函数；
- `npm run site:build` 与测试选择器：消费 WEB 模块登记。

## 7. 路径上的空规则块

无。M0 不新增 `rules: []` 块，也不改动任何既有 @GOV 块。

## 8. boundary 假设

无 @GOV boundary。视觉契约假设：桌面端 `src/styles.css` 的 28 个共享 token 在 M0 期间保持当前值；若桌面端修改这些值，`check-tokens` 必须失败并要求同步门户快照。该假设不涉及文档生命周期或磁盘快照。

## 9. 运行时假设

- Node 18+；Vite 5、TypeScript 5、Vitest 已存在，不新增依赖。
- 门户是纯静态页：无后端、无 Cookie、无第三方请求。
- `site/public/release.json` 只存真实构建字段；M0 没有 DMG 时保持空值，页面显示 `—` 或“尚未发布”。
- 不修改 `.governance/active_scope.json`：该文件当前由进行中的 `ED-PPTX-BATCH1-01` 工作包占用，覆盖会破坏其 Scope。

## 10. 疑似不变量破坏

- 不改 `src/`、`src-tauri/`、桌面构建配置，桌面产物不变。
- 不新增 npm 依赖，`package-lock.json` 不变。
- token 值必须逐字一致；门户 CSS 不得为局部方便改写共享色值。
- 对比度底线：正文与 11px 标签达到 AA；亮锈红不得用于页面底色上的小字。
- 不覆盖 `active_scope.json`；不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / `governance.config.json` / ADUS。

## 11. 验证计划

- `npm run site:check`：28/28 token 一致；3 个字体文件 sha256 一致；6 组对比度全部达标。
- `npm run site:build`：`tsc -p site/tsconfig.json` 0 error；Vite 产出 `site/dist`。
- `npm run site:test`：WEB 契约测试通过。
- `npm run test:plan -- --files <changed_files>` 与同一输入的 `npm run test:related -- --files <changed_files>`：WEB 映射到 `site/tests/site-contract.test.ts`，并因 `package.json` 变化触发前端全量与治理审计。
- `npm run governance:audit`：0 findings。
- 1440×900 与 390×844 的 Chrome headless 截图：首屏、裁决、边界、发布四段版面成立；390 下无横向滚动。

## Scope Lock

- task_type: `CODE_CHANGE`
- governance_phase: `IMPLEMENTATION`
- confirmation: `YES`
- authorization: 2026-12-05 人类批准门户提案并明确下达 M0 指令：“完成 `WEB` 模块的治理登记（更新 `APC` 与相关测试映射），搭建 `site/` 目录骨架、28 个 CSS Token 快照、`check-tokens.mjs` 与 `check-contrast.mjs` 校验脚本，以及响应式基础版面（1440px / 390px）。”
- scope_reason: 先建立可映射、可校验的门户分发面，再进入 M1 交互实现；不触碰桌面运行时。

允许修改的文件：

- `.governance/issues/WEB-PORTAL-M0.md` # 本 Issue Trace
- `.governance/test-governance.json` # WEB 模块、发现根、layer、executable/ignored globs
- `docs/00_core/A-CORE-C-P-01_APC.md` # §4.1 WEB 行、边界说明、变更记录
- `package.json` # 仅新增 site:* scripts，不新增依赖
- `site/**` # 新增门户骨架、token、校验脚本、测试、静态资产

仅在既有 inventory 断言因新增 WEB 模块必须同步时允许：

- `scripts/test_governance.test.mjs` # 只同步计数/模块事实，不得弱化断言

禁止修改的文件：

- `src/**`、`src-tauri/**`、`cloud/**`
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`、`docs/01_modules/**`
- `.governance/active_scope.json`
- `scripts/**`（除上述受限的 `scripts/test_governance.test.mjs`）

机器镜像说明：`.governance/active_scope.json` 当前由另一进行中工作包占用，本次不改写；Scope Lock 以本文件为准，待该工作包闭环后再同步镜像。
