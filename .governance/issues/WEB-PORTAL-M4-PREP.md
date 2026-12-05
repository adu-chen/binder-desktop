---
文档编号：WEB-PORTAL-M4-PREP
文档状态：A
负责模块：WEB
文档职责：Binder 门户 M4 上线前的构建清洁与替换清单预备（不填真实资产）
上游约束：ADU.md §6、ADP.md §3.1/§5、APC §4.1、WEB-PORTAL-M3 Issue Trace
直接承接：site/vite.config.ts、site/M4-RELEASE-CHECKLIST.md、site/README.md
使用边界：仅约束 M4 预备；真实 DMG、真实截图、域名切换、跨浏览器实机验收在 M4 正式触发时另立 Issue Trace
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — WEB-PORTAL-M4-PREP

## 0. 状态

- M4-PREP：完成（构建清洁 + 上线替换清单）。
- WEB-PORTAL：`WAITING_M4`，等待 0.1.0 DMG、真实截图与正式域名。
- M4 正式触发：另立 `WEB-PORTAL-M4` Issue Trace，做真实资产与跨浏览器总检。

## 1. 症状

M3 验收已通过，但 `npm run site:build` 仍有 Vite 对 `noscript.css` 的 public asset 提示；同时缺少一份在 0.1.0 出包后 5 分钟内可执行的替换清单。M4 真实资产填充暂缓，门户需要进入待命挂起状态。

## 2. 入口点

- `site/vite.config.ts`：`noscriptCssStripPlugin` / `noscriptCssRestorePlugin` 在 Vite HTML 处理前后摘除/还原 public `noscript.css` 链接；仍由 `config.base` 决定最终 URL。
- `site/M4-RELEASE-CHECKLIST.md`：截图、`release.json`、`noindex`、`base`/域名的精确位置与验证命令。
- `site/README.md`：M4 待命挂起状态与清单入口。

## 3. 相关规则

无运行时 RULE 适用。WEB 为分发面；约束来自 APC §4.1、M3 的 CSP/无 JS/CLS 契约与测试注册表。

## 4. 相关链路

无产品链路。构建链：`html → pre 摘除 noscript link → Vite HTML 处理 → post 按 base 还原`。发布链：M4 触发后 `release.json → 构建期静态注入 + 运行时增强`。

## 5. 生产者块

新增 `noscriptCssStripPlugin` / `noscriptCssRestorePlugin`（均在 `site/vite.config.ts`），不新增运行时模块。

## 6. 消费者块

`site/M4-RELEASE-CHECKLIST.md` 的 5 分钟步骤；`site/README.md` 状态表。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

无 @GOV boundary。M4 正式发布前不改真实 `release.json`、截图槽位、`noindex` 或 `base`；本次只让构建干净并给出操作位置。

## 9. 运行时假设

- 构建前摘除 `<noscript>` 里的 public `noscript.css` 链接，避免 Vite 解析 public 路径；post 阶段按 `config.base` 还原。
- 还原后的链接指向 public 根下的 `noscript.css`；无 JS 时仍由外部 CSS 恢复全文，CSP 仍为 `style-src 'self'`。
- 清单中的截图路径、`release.json` 字段、`base`/canonical、`noindex` 均为 M4 触发时的唯一操作位置；不在本次代填真实值。

## 10. 疑似不变量破坏

- 不改 `src/`；不新增依赖。
- `site:build` 输出无 `noscript.css` 警告；`dist/noscript.css` 仍存在。
- M1/M2/M3 行为、44 个测试、首屏 CLS、CSP/无 JS/发布空值不回退。
- M4 真实资产仍未填入；页面继续保持预览版未发布状态。

## 11. 验证计划

- `npm run site:build` 输出无 `warn`/`doesn't exist`。
- `dist/index.html` 仍有 `<noscript><link rel="stylesheet" href="./noscript.css">`。
- 无 JS 390：全文、清单、CTA、对照表可读。
- `npm run site:check` / `site:test` 44/44；`test:plan` / `test:related` 以 M4-PREP changed_files 运行。
- 清单文件逐条核对 exact snippets。

## Scope Lock

- task_type: `CODE_CHANGE`
- governance_phase: `IMPLEMENTATION`
- confirmation: `YES`
- authorization: 2026-12-05 项目 Owner 明确要求：“顺手处理掉 Vite 对 `noscript.css` 的构建提示，保证 `npm run site:build` 输出完全干净”；“整理一份简明的《M4 上线替换清单》”；完成后“将 WEB-PORTAL 标记为待命挂起”。
- scope_reason: M4 真实资产暂缓；本次只做构建清洁与清单，不填真实截图/DMG/域名。

允许修改：

- `.governance/issues/WEB-PORTAL-M4-PREP.md`
- `site/vite.config.ts`
- `site/M4-RELEASE-CHECKLIST.md`（新增）
- `site/README.md`

禁止修改：

- `src/**`、`src-tauri/**`、`cloud/**`
- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、ADUS
- `docs/01_modules/**`、`.governance/active_scope.json`
- `scripts/**`
