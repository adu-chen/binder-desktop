# Issue Trace: ACCT-1-2-UI-PORTAL-01

- **Task ID**: `ACCT-1-2-UI-PORTAL-01`
- **Owner**: ACCT 账号与认证客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「ACCT Phase 1 — 单 2」；A2 外部账户门户 URL、A3 换号清态/离线宽限；首轮审计报告 `docs/research/binder-acct-audit-2026-12-08.md`
- **Upstream**: `SYS-ACCT-0-TLS-REAUTH-01` 已打通 AG reauth 透传与 Workbench 启动 `acctStore.refreshAuthStatus()`

## 1. 用户可见症状

账户设置仍嵌在 `SettingsPlaceholders.tsx` 中；安全设置/设备管理/账单没有可用的账户门户入口，购买链接硬编码为 `https://binder.dev/account`；认证过期时账户页没有独立横幅；离线刷新状态可能让用户误以为已被注销；切换账号后旧订阅快照/错误提示可能残留。

## 2. 入口点

- `src/components/settings/SettingsModal.tsx` 的 `account` 页签
- `src/components/settings/SettingsPlaceholders.tsx::AccountSettingsView`（待剥离）
- `src/store/acctStore.ts::{refreshAuthStatus,login,logout,markReauthRequired}`
- `src/services/acctService.ts` 与 `src/services/prvService.ts::openExternalUrl`

## 3. 相关规则

- `BR-ACCT-STATE-001`：认证态查询/变更通知；`reauth_required` 可靠触发且不重复打扰。
- `BR-ACCT-DATA-002`：dev/prod 边界与脱敏投影；前端不返回/不持久化令牌。
- `BR-ENT-DATA-002`：订阅快照只读展示、不缓存、不参与门禁。
- `X-FORBID-007`：前端 Store 只投影后端权威态，不另立登录真值。

## 4. 相关链路

`CLOUD-AUTH`（认证投影/重认证）；`CLOUD-GATE`（订阅快照只读展示）；门户跳转本身不新增链路。

## 5. 生产者块

- `src/components/settings/AccountSettingsView.tsx`（新增，纯展示组件，按 A2/A3 渲染投影）
- `src/services/acctPortal.ts`（新增，URL 协议守卫与子路径解析）
- `src/store/acctStore.ts`（认证/订阅投影与换号清态）
- `src/services/acctService.ts`（凭证 union 与 IPC 封装）

## 6. 消费者块

- `SettingsModal.tsx` 的 `account`/`billing` 页签
- `SettingsPlaceholders.tsx::BillingSettingsView`（复用 Portal URL）
- `src/services/prvService.ts::openExternalUrl`（外部跳转）
- `src/shell/Workbench.tsx` 的启动刷新（SYS 已接线，只读消费，不改）

## 7. 路径上的空规则块

无新增 `rules: []` 块。`AccountSettingsView` 为纯展示组件（ADU §4.3 不要求 @GOV）；`acctPortal` 为纯配置/协议守卫工具，不拥有业务规则。

## 8. boundary 假设

- 前端只投影 `AcctStatus`，不接触 SessionToken 明文；门户链接只接受 https 或 localhost HTTP。
- `reauthRequired=true` 时只显示一次性引导，不自动重试、不循环弹窗。
- 离线错误（`ENT_GATE_UNREACHABLE`/`ENT_GATE_TIMEOUT`）不改变既有 `status`、不置 `reauthRequired`。
- 换号登录成功时清空旧 `subscription`/`authError`/`authPrompted`/`reauthRequired`。

## 9. 运行时假设

- `VITE_BINDER_PORTAL_BASE_URL` 由构建/运行环境注入，默认 `https://binder.dev/account`；非法值回落默认。
- `SettingsModal.test.tsx` 已 mock `acctService`/`entService`/`openExternalUrl`；本单只扩展该文件，不新增前端测试文件，避免撞 ACCT `baseline_frontend_test_files: 0`。
- `SettingsPlaceholders.tsx` 仍导出 `SettingCard`/`SettingRow` 供新组件复用，避免额外样式/基础组件改造。

## 10. 疑似不变量破坏

- 若门户 URL 未校验 `javascript:`/`data:`，会形成注入/钓鱼跳转风险。
- 若 `refreshAuthStatus` 在离线时清 `status` 或置 `reauthRequired`，会伪造注销并触发循环认证提示。
- 若换号登录不清订阅快照，会把 A 账号的套餐/用量显示给 B 账号。
- 若登录表单继续写死密码字段而没有凭证 union，会与 A1 的 OAuth 预留冲突。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx`
- 新增断言：Portal URL 协议守卫（https/localhost/拒绝 javascript）、登录态门户入口、`reauthRequired` 横幅、离线保留 status、换号清订阅、A1 OAuth 凭证 unsupported。
- `npm run test:governance`（30/30、findings: []）
- 未验证：真实浏览器外链打开、真实 macOS 窗口布局、真实账户门户路由。

## Scope Lock

- 允许修改：`.governance/issues/ACCT-1-2-UI-PORTAL-01.md`、`.governance/scopes/ACCT-1-2-UI-PORTAL-01.json`、`src/components/settings/AccountSettingsView.tsx`（新增）、`src/components/settings/SettingsPlaceholders.tsx`、`src/components/settings/SettingsModal.tsx`、`src/components/settings/SettingsModal.test.tsx`、`src/services/acctPortal.ts`（新增）、`src/services/acctService.ts`、`src/store/acctStore.ts`。
- 禁止修改：`src-tauri/**`、`cloud/**`、`src/components/ag/**`、`src/shell/**`、`src/components/ed/**`、`src/components/prv/**`、`src/services/uiAgentBridge*`、`src/services/layoutAuditProbe.ts`、`src/services/surfaces/**`、`src/components/shell/**`、全部治理控制文档与测试治理脚本。
- 说明：不新增前端测试文件，只扩展 `SettingsModal.test.tsx`；Phase 2 再登记 ACCT 独立测试基线。

---

## Task Runtime Report — ACCT-1-2-UI-PORTAL-01

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: `.governance/issues/ACCT-1-2-UI-PORTAL-01.md`

changed_files:
  - `src/components/settings/AccountSettingsView.tsx` # 新增独立账户视图（登录/reauth/门户/登出）
  - `src/components/settings/SettingsPlaceholders.tsx` # 剥离旧账户视图；Billing 改用统一 Portal URL
  - `src/components/settings/SettingsModal.tsx` # 改为引用独立 AccountSettingsView
  - `src/components/settings/SettingsModal.test.tsx` # 在既有 9 用例内扩充门户协议/有效期/离线/换号/A1/节流断言
  - `src/services/acctPortal.ts` # 新增 Portal Base URL 解析与协议守卫
  - `src/services/acctService.ts` # 新增 AcctCredential union 与 acctLoginWithCredential
  - `src/store/acctStore.ts` # 离线保留、reauth 横幅保留、换号清态、loginWithCredential
  - `.governance/issues/ACCT-1-2-UI-PORTAL-01.md`
  - `.governance/scopes/ACCT-1-2-UI-PORTAL-01.json`

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: SYS-ACCT-0 已接 Workbench 启动 refresh 与 AG 结构化 reauth；本单只消费 acctStore/acctService 与既有 SettingsModal 结构，不新增测试文件。

mapping_chain:
  status: complete
  evidence: 实现 BR-ACCT-STATE-001（reauth 引导/不重复打扰）、BR-ACCT-DATA-002（脱敏投影/不返回令牌）、X-FORBID-007（前端只投影后端权威态）、BR-ENT-DATA-002（订阅只读）；未新增 RULE/CHAIN/TERM/CONSTRAINT。

test_impact:
  changed_files: src/services/acctService.ts, src/services/acctPortal.ts, src/store/acctStore.ts, src/components/settings/AccountSettingsView.tsx, src/components/settings/SettingsPlaceholders.tsx, src/components/settings/SettingsModal.tsx, src/components/settings/SettingsModal.test.tsx
  direct_modules: ACCT, AG, ENT, GW, SYS
  affected_modules: ACCT, AG, AST, CBT, DE, DOC, ED, ENT, GW, KB, PRV, REF, SYS, TPL, WS
  selection: selector 建议 npm test + tsc + cargo test + governance:audit；本次按派单门禁执行 SettingsModal/AgentUI + tsc + governance，并追加全量前端基线

validation:
  - `npx tsc --noEmit` # passed（0）
  - `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx` # passed 106/106（SettingsModal 仍 9 用例，未新增文件）
  - `npm run test:governance` # passed 30/30，findings: []，warnings: []
  - `npm test` # 1338/1346；8 个失败在并行 ED/PRV/AG 用例，SettingsModal/AgentUI 本体通过

stop_conditions:
  - 无

recovery:
  - 无

unresolved_items:
  - 真实浏览器外链打开、真实 macOS 窗口布局、生产账户门户 `/security`、`/devices`、`/billing` 路由未验证。
  - OAuth/魔法链接 UI 未实现；只预埋 `AcctCredential` union，当前明确返回 `ACCT_CREDENTIAL_UNSUPPORTED`。
  - ACCT 独立前端测试文件与 `baseline_frontend_test_files` 登记按指令留 Phase 2；本单仅扩展现有 9 个用例，避免撞治理基线。
  - 并行组新增 `src/components/settings/BillingSettingsView.tsx`（独立 ENT Billing 组件）尚未由 SettingsModal 接线；本单只在旧 Billing 视图内改用统一 Portal URL，未触碰该并行文件。
  - `.governance/active_scope.json` 指针未由本组改写（避免与并行 ED Scope 冲突）；两个 ACCT Scope 文件已建立，待 SYS 登记/归档。
  - **外部提交观察**：并行 SYS/治理会话在 2026-12-08 08:38:50 创建 `8fcfb232 feat(acct): OS Keychain lifecycle, session renewal and account portal`，已包含本单主要代码/测试。本会话未执行 `git commit`；当前未提交 delta 仅为本报告与 Scope 状态。请 SYS 确认该提交是否走完审阅流程。
