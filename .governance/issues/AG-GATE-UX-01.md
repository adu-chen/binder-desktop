---
文档编号：AG-GATE-UX-01
文档状态：A
负责模块：AG（AgentPanel 门禁交互）+ ACCT/ENT（投影节流）+ SYS（设置直达）
文档职责：S3——AgentPanel 三路门禁分流、should_prompt_auth 节流、设置中心指定页签直达
上游约束：ADU.md、ADP.md、A-ACCT-M-T-01（§3.1）、A-ENT-M-T-01（§3.1）、BR-ACCT-STATE-001、BR-ENT-VERIFY-001、BR-SYS-OBS-001、X-FORBID-007
直接承接：2026-12-05 人类《S3：AgentPanel 门禁闭环与 should_prompt_auth 节流》指令
使用边界：不改 Rust 后端与 cloud/；不新增模型调用路径
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — AG-GATE-UX-01

## 1. 用户可见症状

模型调用失败时 AgentPanel 只有一段错误文本：登录过期、额度耗尽、断网三类原因混在一起，用户无法一键去登录/订阅/配 BYOK；重复失败反复打扰认证，设置中心也没有从 Agent 面板直达的入口。

## 2. 入口点

`src/components/ag/AgentPanel.tsx`、`src/components/ag/ModelConfig.tsx`、`src/store/acctStore.ts`、`src/shell/Workbench.tsx`、`src/services/binderEvents.ts`。

## 3. 相关规则

`BR-ACCT-STATE-001`（reauth 可靠触发/不重复打扰）、`BR-ENT-VERIFY-001`（拒绝不可绕过）、`BR-SYS-OBS-001`（错误形状）、`BR-ENT-DATA-002`（订阅只读）。

## 4. 相关链路

`CLOUD-AUTH`、`CLOUD-GATE`、`AG-TURN`；不新增链路。

## 5. 生产者块

`classifyAgentGateError`、`acctStore.claimAuthPrompt`、`binder:open-settings` 事件。

## 6. 消费者块

AgentPanel 门禁提示条、SettingsModal 页签、Workbench 事件监听、ModelConfig。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- 三路分流以错误码为准：认证（ENT_NO_TOKEN/ENT_AUTH_DENIED/reauth）、订阅额度（ENT_GATE_DENIED/AG_QUOTA_EXCEEDED）、网络（ENT_GATE_UNREACHABLE/AG_GW_UNREACHABLE/AG_GW_TIMEOUT/AG_GATE_OFFLINE）。
- 认证提示每会话至多一次（`claimAuthPrompt`），登录成功重置；断网不触发认证。
- 设置直达经 `binder:open-settings {tab}`，Workbench 打开对应 initialTab。

## 9. 运行时假设

- AgentPanel 从最新 `error` 消息解析 `[CODE]`；不改变消息持久化格式。
- `ent_subscription_status`/`acct_*` 命令已在 S1a/S1b 注册。

## 10. 疑似不变量破坏

- 不得把 quota 耗尽当登录过期（不得清账号/触发 reauth）。
- 不得重复弹认证或阻塞本地写作/预览/导出。

## 11. 验证计划

AgentUI（三路分流/节流）、SettingsModal（initialTab 直达）、store 投影；`tsc`、`build`、`governance:generate`、`audit` 0 findings。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类 S3 指令）
- 允许：`src/shell/Workbench.tsx`、`src/services/binderEvents.ts`、`src/services/agService.ts`、`src/components/ag/AgentPanel.tsx`、`src/components/ag/ModelConfig.tsx`、`src/store/acctStore.ts`、`src/components/ag/AgentUI.test.tsx`、`src/components/settings/SettingsModal.test.tsx`、`src/styles.css`、`docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md`、`scripts/test_governance.test.mjs`、`.governance/issues/AG-GATE-UX-01.md`、`.governance/active_scope.json`、ADUS（生成）
- 禁止：`src-tauri/**`、`cloud/**`、治理控制文档

---

## Task Runtime Report — AG-GATE-UX-01（S3）

### 0. final_state

`READY`。AgentPanel 三路门禁分流、认证提示节流、设置页签直达已接线；构建与治理门禁全绿。

### 1. changed_files

- `src/components/ag/AgentPanel.tsx`：新增 `classifyAgentGateError` 与门禁提示条（auth/quota/network 三路）；auth 触发 `markReauthRequired()` + `claimAuthPrompt()`；quota 保留登录态并提供 billing/models 入口；network 仅提示重试。
- `src/store/acctStore.ts`：新增 `authPrompted` 与 `claimAuthPrompt()`；登录成功重置节流标记。
- `src/services/binderEvents.ts`：新增 `binder:open-settings {tab}` 事件。
- `src/shell/Workbench.tsx`：`settingsTab` 状态 + 事件监听 + `SettingsModal initialTab`。
- `src/components/settings/SettingsModal.tsx`：`initialTab` 变化同步激活页签。
- `src/components/ag/ModelConfig.tsx`：`reauth_required` 时同步 `acctStore.markReauthRequired()`。
- `src/styles.css`：门禁提示条样式。
- `src/components/ag/AgentUI.test.tsx`：+4 门禁分流/节流用例。
- `src/components/settings/SettingsModal.test.tsx`：+1 initialTab 直达用例。
- `docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md`：补 S3 交互投影契约。
- `scripts/test_governance.test.mjs`：AG 测试计数 229→234。
- `.governance/issues/AG-GATE-UX-01.md`、`.governance/active_scope.json`、ADUS（生成）。

### 2. validation

- `npx tsc --noEmit` # passed
- `npm run build` # passed（23.48s）
- `src/components/ag/AgentUI.test.tsx` # 90/90 passed（含 4 个门禁分流/节流用例）
- `src/components/settings/SettingsModal.test.tsx` # 9/9 passed（含 initialTab 直达）
- `test:governance` inventory # passed（AG=234，其余基线不变）
- `governance:generate` # passed（750 @GOV / 139 规则 / 264 REQ_MAP / 203 资产 / 2027 用例）
- `governance:audit` # passed（0 findings / 0 failed checks）

### 3. 诚实声明

- 未改 `src-tauri/**` 与 `cloud/**`；未跑全量前端/Rust 回归，验证为 tsc + build + AgentUI/设置定向单测 + 治理门禁。
- Workbench 的 `binder:open-settings` 监听属于组件内胶水，未单独做 Workbench 集成测试；已验证 AgentPanel 发出事件、SettingsModal 按 `initialTab` 切页（两侧行为分别有测试，接线为代码审查）。
- 门禁分类基于错误消息 `[CODE]` 前缀与 `reauth_required` 文本；未改 agService 错误消息格式。
- `should_prompt_auth` 为前端会话级节流（`authPrompted`），不是全局持久化；刷新/新会话后重置。

### 4. unresolved_items

- Workbench 事件直达缺独立集成测试（当前两侧单测 + 审查）。
- 认证提示条为内联一次性提示，未做全局 toast 节流（当前无 toast 通道）。
- 全量回归未跑。
