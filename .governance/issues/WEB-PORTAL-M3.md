---
文档编号：WEB-PORTAL-M3
文档状态：A
负责模块：WEB
文档职责：Binder 门户 M3（顶栏反色、幕次刻度、第四幕槽位、第五幕发布增强、CSP）的修改前溯源与 Scope Lock
上游约束：ADU.md §6、ADP.md §3.1/§5、APC §4.1、WEB-PORTAL-M2 Issue Trace
直接承接：site/src/chrome.ts、release.ts、release-model.ts、site/public/_headers、noscript.css
使用边界：仅约束 M3；M4 上线总检、真实 DMG/截图、域名与跨浏览器验收不在本记录内
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — WEB-PORTAL-M3（顶栏反色 / 刻度 / 发布增强 / CSP）

## 1. 用户可见症状

顶栏在进入墨色封底时仍是纸色，形成一条突兀的亮条；左侧没有 5 个幕次刻度，长页滚动时缺少位置感。第四幕没有真实构建截图的可挂载槽位；第五幕的 `release.json` 只是静态空值，没有运行时增强，CSP 响应头也尚未落地。无 JS 时发布清单可读，但无法在不重建的情况下反映真实发布字段。

## 2. 入口点

- `site/src/main.ts` → `mountChrome()` / `mountRelease()`。
- 顶栏/刻度：`site/src/chrome.ts`，滚动边界用 `requestAnimationFrame` 合并；幕次链接 `[data-section-link]`。
- 发布：`site/src/release.ts` 读取 `./release.json`；`site/src/release-model.ts` 共享纯格式化；`site/vite.config.ts` 在构建时把同一模型注入静态 HTML（无 JS 基线）。
- 第四幕槽位：`site/index.html` 的 `[data-build-shot]`，默认 `hidden`。

## 3. 相关规则

无运行时 `BR-*` / `X-*` 规则适用。WEB 为分发面；约束来自 APC §4.1、测试注册表、M0 token/对比度契约与 M3 的 CSP/无 JS/CLS 不变量。

不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

无产品链路。滚动链：`scroll → rAF → footer 边界/幕次边界 → topbar/index class`。发布链：`release.json → build 时静态注入 + 运行时 fetch 增强`。无网络模型调用。

## 5. 生产者块

无 @GOV。新增：

- `chrome.ts`：顶栏反色、5 刻度当前幕；
- `release-model.ts`：发布字段归一化/校验/格式化（空值、未公证、unsafe URL）；
- `release.ts`：运行时 fetch + DOM 更新；
- `vite.config.ts` 的 `transformIndexHtml`：用同一模型生成无 JS 静态 CTA/清单；
- `_headers` / `noscript.css`：CSP 与无 JS 外链样式。

## 6. 消费者块

无 @GOV。消费者：`site/index.html`、`site/src/styles/site.css`、`site/tests/release-model.test.ts`、`site/tests/site-contract.test.ts`。

## 7. 路径上的空规则块

无。不新增 `rules: []`。

## 8. boundary 假设

无 @GOV boundary。静态初始态假设：无 JS 时发布清单与禁用 CTA 可读；构建时注入使用同一 `release.json`，不产生双源；第四幕截图槽位默认隐藏，不渲染空框/假图。

## 9. 运行时假设

- 顶栏反色只改颜色/边框，不改高度；`prefers-reduced-motion` 下过渡为 0.01ms；边界使用 8px 迟滞避免抖动。
- 幕次当前项以视口 96px 阅读线判定；5 个刻度与 `#book/#review/#inline/#bounds/#release` 一一对应。
- 发布 `url` 仅接受 `https://`、`/`、`./`；`url + size>0 + 64 位 sha256 + notarized 非 null` 才视为已发布；`notarized:false` 仍可下载但明示未公证。
- CSP 为 `style-src 'self'`，因此无 JS 的 `<noscript>` 样式改为外链 `noscript.css`，不使用内联 `<style>`。
- 运行时 fetch 失败时保留构建时静态基线，不显示错误弹窗。

## 10. 疑似不变量破坏

- 不改 `src/` / `src-tauri/`；不新增依赖。
- M1/M2 hero、ledger、inline 行为与测试不回退；首屏初始 CLS 仍为 0。
- 顶栏/刻度/发布增强不产生 CLS；颜色过渡不改变布局。
- `release.json` 是唯一发布数据源；构建注入与运行时增强共用 `release-model`，不手工维护第二套数字。
- 04 幕做/不做与转换收据的颜色仍为 M0 token，对比度不回退。
- 05 幕墨色封底上的小字继续使用 `--site-paper-faint`（对比度达标）。

## 11. 验证计划

- `npm run site:check` / `site:build` / `site:test`。
- `release-model.test.ts`：空值、已发布、未公证、unsafe URL、短 sha、size 格式化、rows 完整性。
- `site-contract.test.ts`：5 个刻度、截图槽位 hidden、发布字段挂载点、`_headers` CSP（无 unsafe-inline）、`noscript.css` 外链。
- CDP 1440/390：滚到 5 幕检查刻度；滚到封底检查顶栏/刻度反色；回到纸色；`prefers-reduced-motion` 下过渡时长；CLS 0；Tab 焦点环。
- 发布运行时：用注入 fetch 模拟真实字段，检查 CTA 激活、href、SIZE/SHA/NOTARIZED 更新；空值保留禁用。
- 无 JS 390/1440：发布清单/CTA、第四幕、对照表可读；无内联 style 依赖；`_headers` 文件在 dist。
- `test:plan -- --files <M3 files>`；仓库级既有 gate 按 Owner 放行口径记录。

## Scope Lock

- task_type: `CODE_CHANGE`
- governance_phase: `IMPLEMENTATION`
- confirmation: `YES`
- authorization: 2026-12-05 项目 Owner 明确回复：“正式放行进入 M3 阶段（第四幕边界账本与转换收据、第五幕墨色封底与发布清单、顶栏反色收口）……”并要求接入 `release.ts`、预留截图槽位、CSP 与无 JS 校验。
- scope_reason: M2 已验收；M3 只收口 `site/` 的顶栏/刻度/发布/CSP，不改主工程、不新增依赖。

允许修改：

- `.governance/issues/WEB-PORTAL-M3.md`
- `.governance/test-governance.json`（WEB 测试文件预算 4 → 5）
- `site/index.html`
- `site/src/main.ts`
- `site/src/chrome.ts`（新增）
- `site/src/release.ts`（新增）
- `site/src/release-model.ts`（新增）
- `site/src/styles/site.css`
- `site/vite.config.ts`（构建时发布静态注入）
- `site/public/release.json`（补 build 字段）
- `site/public/_headers`（新增）
- `site/public/noscript.css`（新增）
- `site/tests/release-model.test.ts`（新增）
- `site/tests/site-contract.test.ts`
- `site/README.md`

禁止修改：

- `src/**`、`src-tauri/**`、`cloud/**`
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、ADUS
- `docs/01_modules/**`、`.governance/active_scope.json`
- `scripts/**`
