---
文档编号：ACCT-SETTINGS-UI-01
文档状态：A
负责模块：ACCT/ENT（前端投影）+ SYS（设置中心）
文档职责：S2——acctStore/服务投影、设置中心账户与订阅真实界面、reauth 清态、只读配额与门户外链
上游约束：ADU.md、ADP.md、A-ACCT-M-T-01（§3.1）、A-ENT-M-T-01、A-ENT-I-P-01、X-FORBID-007、BR-ENT-DATA-002、DESKTOP_INLINE_PAYMENT=false
直接承接：2026-12-05 人类《S2：前端 ACCT/ENT 状态投影与设置中心真实界面》指令
使用边界：不改 Rust/cloud/AgentPanel；不做 S3 门禁分流
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — ACCT-SETTINGS-UI-01

## 1. 用户可见症状

设置中心「账户与用户管理」「订阅与配额」仍是“规划中”占位：登录按钮禁用、套餐与用量为假示例，无法看到 S1a/S1b 已落地的真实登录态与配额快照。

## 2. 入口点

`src/services/acctService.ts`、`src/services/entService.ts`、`src/store/acctStore.ts`、`src/components/settings/SettingsPlaceholders.tsx`、`SettingsModal.tsx`。

## 3. 相关规则

`X-FORBID-007`（只投影后端权威态）、`BR-ENT-DATA-002`（只读展示/不缓存/不参与门禁）、`BR-ACCT-STATE-001`（reauth 清态）、`BR-ACCT-DATA-001/002`（令牌不落前端）。

## 4. 相关链路

`CLOUD-AUTH`、`CLOUD-GATE`；不新增链路。

## 5. 生产者块

`acctStore`（状态投影 + 动作）、`acctService`/`entService`（invoke 封装）。

## 6. 消费者块

`AccountSettingsView`、`BillingSettingsView`、SettingsModal 导航。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- 前端不持久化令牌/凭证；订阅快照不写 localStorage/IndexedDB。
- `reauth_required` → 清订阅、账号置未认证、标记重认证。
- 未登录不请求 `ent_subscription_status`；购买走 `prv.open_url` 外链 `https://binder.dev/account`，无内嵌支付。

## 9. 运行时假设

- Tauri 命令 `acct_status`/`acct_login`/`acct_logout`/`ent_subscription_status` 已在 S1a/S1b 注册。
- invoke 错误携带 `code`/`reauth_required`。

## 10. 疑似不变量破坏

- 不得用占位套餐/示例用量冒充真实快照。
- 不得在 reauth 后保留旧账号或订阅展示。

## 11. 验证计划

`tsc`、`npm run build`、`SettingsModal.test.tsx`（store 投影/登录/登出/401 清态/配额/门户/未登录）、`governance:generate` + `audit` 0 findings；`test:governance` inventory 通过。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类 S2 指令）
- 允许：`src/services/acctService.ts`、`src/services/entService.ts`、`src/store/acctStore.ts`、`src/components/settings/**`、`src/styles.css`、`docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md`、`scripts/test_governance.test.mjs`（仅测试计数基线）、`.governance/issues/ACCT-SETTINGS-UI-01.md`、`.governance/active_scope.json`、ADUS（生成）
- 禁止：`src-tauri/**`、`cloud/**`、`src/components/ag/AgentPanel.tsx`、治理控制文档

---

## Task Runtime Report — ACCT-SETTINGS-UI-01（S2）

### 0. final_state

`READY`。账户/订阅两块设置界面已接真实后端命令；`acctStore` 只读投影、reauth 清态；构建与治理门禁通过。

### 1. changed_files

- `src/services/acctService.ts`、`src/services/entService.ts`（新增）：invoke 封装，类型与错误形状。
- `src/store/acctStore.ts`（新增）：`status/authLoading/authError/reauthRequired/subscription` 投影 + `refreshAuthStatus/login/logout/refreshSubscription/markReauthRequired`；不持久化任何令牌/凭证/快照。
- `src/components/settings/SettingsPlaceholders.tsx`：替换 Account/Billing 占位为真实视图（并入既有 SYS 归属文件，避免新增未登记源文件）。
- `src/components/settings/SettingsModal.tsx`：account/billing `live: true`，移除“占位预览”；Billing 可跳回账户页。
- `src/styles.css`：登录表单/错误条/配额样式。
- `src/components/settings/SettingsModal.test.tsx`：+4 用例（store 投影与 reauth 清态、登录/退出、真实配额+门户外链、未登录引导），共 8/8。
- `docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md`：补前端投影契约。
- `scripts/test_governance.test.mjs`：SYS 76→80、AG 225→229（SettingsModal 新增 4 用例后的 inventory 基线）。
- `.governance/issues/ACCT-SETTINGS-UI-01.md`、`.governance/active_scope.json`、ADUS（生成）。

### 2. validation

- `npx tsc --noEmit` # passed
- `npm run build` # passed（25.73s）
- `SettingsModal.test.tsx` # 8/8 passed
- `test:governance` inventory # passed（SYS=80、AG=229、WS=59、ED=570 与基线一致）
- `governance:generate` # passed（750 @GOV / 139 规则 / 264 REQ_MAP / 203 资产 / 2022 用例）
- `governance:audit` # passed（0 findings / 0 failed checks）

### 3. 诚实声明

- 未改 `src-tauri/**`、`cloud/**`、`AgentPanel.tsx`；S3 门禁分流仍未接。
- 未跑全量前端/Rust 回归；本轮验证为 tsc + build + 设置定向单测 + 治理门禁。
- 账户页在 dev 模式密码留空时提交占位凭证 `"dev"`（网关 dev 登录不校验密码）；prod 要求非空密码。
- 订阅门户外链固定为 `https://binder.dev/account`（文档域），未内嵌支付。
- 为吸收新增用例，修改了测试计数基线（SYS/AG）；未改 `.governance/test-governance.json`。

### 4. unresolved_items

- 团队/多端设备、账单/兑换仍为“后续版本”说明，无假按钮。
- AgentPanel 的 `ENT_NO_TOKEN`/`GateDenied`/`AG_QUOTA_EXCEEDED` 分流与 `should_prompt_auth` 节流归 S3。
- 订阅快照仅在进入账单页时拉取，无定时刷新；生产门户 URL/路径需产品确认。
